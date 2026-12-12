import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildProviderManifest, distributeCommand, DistributeIo } from "../src/commands/distribute";
import { PackageManifest } from "../src/definitions/package-defs";

const TOKEN = "staff-secret-token-123";
const VACC = "testvacc";
const SERVER = "https://server.example.org";

interface Recorder {
  io: DistributeIo;
  steps: string[];
  uploadedManifest: Buffer | null;
  requests: { url: string; init: RequestInit }[];
  printed: () => string;
}

function recorder(answer: { status: number; body: unknown }, env: NodeJS.ProcessEnv = { NEORADAR_STAFF_TOKEN: TOKEN, CF_API_TOKEN: "cf" }): Recorder {
  let printed = "";
  const record: Recorder = {
    steps: [],
    uploadedManifest: null,
    requests: [],
    printed: () => printed,
    io: undefined as unknown as DistributeIo,
  };
  record.io = {
    env,
    stdout: { write: (text: string) => (printed += text) },
    stderr: { write: (text: string) => (printed += text) },
    fetch: (async (url: string, init: RequestInit) => {
      record.steps.push("release");
      record.requests.push({ url, init });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch,
    upload: async (sourceDir: string) => {
      record.steps.push("upload");
      record.uploadedManifest = fs.readFileSync(path.join(sourceDir, "manifest.json"));
    },
    purge: async (options) => {
      record.steps.push("purge");
      return options.urls.length;
    },
  };
  return record;
}

function makeEnvironment(): string {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-distribute-release-"));
  const packageDir = path.join(envDir, "package");
  fs.mkdirSync(path.join(packageDir, "profiles", "LON"), { recursive: true });
  fs.writeFileSync(path.join(packageDir, "profiles", "LON", "LON_S.stp"), JSON.stringify({ name: "LON_S", map: { center: { x: 0, y: 0 }, zoom: 7, items: [] } }));
  fs.writeFileSync(path.join(packageDir, "manifest.json"), JSON.stringify({ name: "Test", id: "TEST_2.3.0", version: "2.3.0", namespace: VACC, mapLayers: [] }));
  fs.writeFileSync(
    path.join(envDir, "config.json"),
    JSON.stringify({
      sectorFileFromGNG: false,
      publish: { provider: "r2", bucketName: "b", endpoint: "https://acc.r2.cloudflarestorage.com", baseUrl: "https://pkg.example.org/testvacc", cloudflare: { zoneId: "z" } },
    })
  );
  return envDir;
}

const sha256Hex = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");

async function runDistribute(envDir: string, io: DistributeIo, publish: boolean, release: { vacc?: string; server?: string; notes?: string }): Promise<number | string | undefined> {
  const previous = process.exitCode;
  process.exitCode = undefined;
  try {
    await distributeCommand(envDir, undefined, undefined, true, publish, false, release, io);
    return process.exitCode;
  } finally {
    process.exitCode = previous;
  }
}

test("buildProviderManifest_FullRelease_WritesProfilesRevisionZeroAndForwardSlashPaths", () => {
  const manifest = { id: "T_1", name: "T", version: "2.3.0", namespace: VACC, createdAt: "2026-12-01T00:00:00.000Z" } as PackageManifest;

  const provider = buildProviderManifest(manifest, {
    downloadUrl: "https://pkg/dist/T_1.zip",
    baseUrl: "https://pkg",
    zipSize: 10,
    zipChecksum: "ab",
    files: [{ path: "profiles\\LON\\LON_S.stp", size: 2, checksum: "cd", isRequired: true }],
    now: new Date("2026-12-04T10:00:00.000Z"),
  });

  assert.equal(provider.packageInfo.profilesRevision, 0);
  assert.deepEqual(
    provider.packageInfo.files?.map((file) => file.path),
    ["profiles/LON/LON_S.stp"]
  );
  assert.equal(provider.packageInfo.deltaFilesBaseUrl, "https://pkg/files");
});

test("distribute_Publish_PostsThePackageReleaseAfterUploadAndPurge_WithTheUploadedManifestSha256", async () => {
  const envDir = makeEnvironment();
  try {
    const record = recorder({ status: 201, body: { id: 4, kind: "package", version: "2.3.0", profilesRevision: 0, manifestSha256: "x", notes: "n", releasedAtUtc: "2026-12-04T10:00:00Z", releasedBy: "staff" } });

    const exitCode = await runDistribute(envDir, record.io, true, { vacc: VACC, server: SERVER, notes: "Paris ASR fix" });

    assert.equal(exitCode, undefined, record.printed());
    assert.deepEqual(record.steps, ["upload", "purge", "release"]);
    assert.equal(record.requests[0].url, `${SERVER}/v1/${VACC}/admin/package/releases`);
    assert.equal((record.requests[0].init.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);
    const body = JSON.parse(String(record.requests[0].init.body));
    assert.deepEqual(body, { kind: "package", version: "2.3.0", profilesRevision: 0, manifestSha256: sha256Hex(record.uploadedManifest!), notes: "Paris ASR fix" });
    const uploaded = JSON.parse(record.uploadedManifest!.toString("utf-8"));
    assert.equal(uploaded.packageInfo.profilesRevision, 0);
    assert.ok(uploaded.packageInfo.files.every((file: { path: string }) => !file.path.includes("\\")), "no backslash in any path");
    assert.match(record.printed(), /recorded the package release 2\.3\.0 revision 0/);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("distribute_ServerRefusesTheRelease_ExitsNonZeroPrintingTheSentenceAndThatTheUploadStays", async () => {
  const envDir = makeEnvironment();
  try {
    const sentence = "the manifest at https://pkg.example.org/testvacc/manifest.json is version 2.2.0 revision 0, the release claims 2.3.0";
    const record = recorder({ status: 409, body: { code: "manifest_mismatch", error: sentence } });

    const exitCode = await runDistribute(envDir, record.io, true, { vacc: VACC, server: SERVER });

    assert.equal(exitCode, 1);
    assert.deepEqual(record.steps, ["upload", "purge", "release"]);
    assert.ok(record.printed().includes(sentence), record.printed());
    assert.match(record.printed(), /upload is not undone/);
    assert.ok(!record.printed().includes(TOKEN), "the token is never printed");
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("distribute_PublishWithoutTheStaffToken_RefusesBeforeBuildingOrUploading", async () => {
  const envDir = makeEnvironment();
  try {
    const record = recorder({ status: 201, body: {} }, { CF_API_TOKEN: "cf" });

    const exitCode = await runDistribute(envDir, record.io, true, { vacc: VACC, server: SERVER });

    assert.equal(exitCode, 1);
    assert.deepEqual(record.steps, []);
    assert.ok(!fs.existsSync(path.join(envDir, "dist")), "nothing is zipped");
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("distribute_PublishWithoutVacc_RefusesBeforeUploading", async () => {
  const envDir = makeEnvironment();
  try {
    const record = recorder({ status: 201, body: {} });

    const exitCode = await runDistribute(envDir, record.io, true, { server: SERVER });

    assert.equal(exitCode, 1);
    assert.deepEqual(record.steps, []);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("distribute_WithoutPublish_PostsNothing", async () => {
  const envDir = makeEnvironment();
  try {
    const record = recorder({ status: 201, body: {} });

    const exitCode = await runDistribute(envDir, record.io, false, { vacc: VACC, server: SERVER });

    assert.equal(exitCode, undefined);
    assert.deepEqual(record.steps, []);
    assert.ok(fs.existsSync(path.join(envDir, "dist", "TEST_2.3.0.zip")), "the zip is built");
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("distribute_PublishWithNoPackageManifest_ExitsNonZero", async () => {
  const envDir = makeEnvironment();
  try {
    fs.rmSync(path.join(envDir, "package", "manifest.json"));
    const record = recorder({ status: 201, body: {} });

    const exitCode = await runDistribute(envDir, record.io, true, { vacc: VACC, server: SERVER });

    assert.equal(exitCode, 1);
    assert.deepEqual(record.steps, []);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});
