import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { distributeProfiles, DistributeProfilesIo, guardProfilesPath, OutsideProfilesError, ProfilesDeltaTree } from "../src/commands/distribute-profiles";
import { LICENSED_ARTIFACT_EXCLUDE_PATTERNS, processAllFiles } from "../src/helper/publish/file-scanner";
import { PublishBucket } from "../src/helper/publish/s3-uploader";

const TOKEN = "staff-secret-token-456";
const VACC = "testvacc";
const SERVER = "https://server.example.org";
const BASE_URL = "https://pkg.example.org/testvacc";
const MANIFEST_URL = `${BASE_URL}/manifest.json`;
const NOW = new Date("2026-12-04T12:00:00.000Z");

const sha256Hex = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");

const layerFile = (name: string, uuids: string[]): string =>
  JSON.stringify({ type: "FeatureCollection", name, items: uuids.map((uuid) => ({ uuid, name: uuid })), features: uuids.map((uuid) => ({ type: "Feature", properties: { uuid }, geometry: null })) });

const profile = (name: string, uuids: string[], atmSystem?: string): string =>
  JSON.stringify({ name, ...(atmSystem ? { atmSystem } : {}), map: { center: { x: 0, y: 0 }, zoom: 7, items: uuids.map((uuid) => ({ showLabel: false, uuid })) } }, null, 2);

interface Fixture {
  envDir: string;
  packageDir: string;
  published: Record<string, any>;
}

// A working copy byte-identical to its published 2.3.0 revision 7, whose manifest spells one path with "\" as a Windows publish did.
async function makeFixture(): Promise<Fixture> {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-distribute-profiles-"));
  const packageDir = path.join(envDir, "package");
  fs.mkdirSync(path.join(packageDir, "datasets", "maps"), { recursive: true });
  fs.mkdirSync(path.join(packageDir, "systems", "default"), { recursive: true });
  fs.mkdirSync(path.join(packageDir, "profiles", "LON"), { recursive: true });
  fs.writeFileSync(
    path.join(packageDir, "manifest.json"),
    JSON.stringify({ name: "Test", id: "TEST_2.3.0", version: "2.3.0", namespace: VACC, mapLayers: [{ name: "Geo", type: "geojson", source: "geo" }, { name: "RMAs", type: "geojson", source: "maps/rmas" }] })
  );
  fs.writeFileSync(path.join(packageDir, "datasets", "geo.geojson"), layerFile("Geo", ["geo-a", "geo-b"]));
  fs.writeFileSync(path.join(packageDir, "datasets", "maps", "rmas.geojson"), layerFile("RMAs", ["rma-1"]));
  fs.writeFileSync(path.join(packageDir, "datasets", "extra.geojson"), layerFile("Extra", ["extra-1"]));
  fs.writeFileSync(path.join(packageDir, "systems", "default", "labels.json"), "{}");
  fs.writeFileSync(path.join(packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-a"], "default"));
  fs.writeFileSync(path.join(packageDir, "profiles", "LON", "LON_N.stp"), profile("LON_N", ["rma-1"]));
  fs.writeFileSync(
    path.join(envDir, "config.json"),
    JSON.stringify({
      sectorFileFromGNG: false,
      publish: { provider: "r2", bucketName: "b", endpoint: "https://acc.r2.cloudflarestorage.com", baseUrl: BASE_URL, s3Path: "testvacc", cloudflare: { zoneId: "z" } },
    })
  );

  const files = (await processAllFiles(packageDir, LICENSED_ARTIFACT_EXCLUDE_PATTERNS, true)).map((file) =>
    file.path === "datasets/geo.geojson" ? { ...file, path: "datasets\\geo.geojson" } : file
  );
  const published = {
    schemaVersion: "1.0.0",
    updatedAt: "2026-12-01T00:00:00.000Z",
    packageInfo: {
      id: "TEST_2.3.0",
      name: "Test",
      description: "",
      version: "2.3.0",
      namespace: VACC,
      createdAt: "2026-12-01T00:00:00.000Z",
      downloadUrl: `${BASE_URL}/dist/TEST_2.3.0.zip`,
      deltaFilesBaseUrl: `${BASE_URL}/files`,
      size: 1234,
      checksums: { sha256: "zip-sha" },
      profilesRevision: 7,
      files,
    },
  };
  return { envDir, packageDir, published };
}

interface Run {
  exitCode: number;
  steps: string[];
  puts: Map<string, Buffer>;
  releaseBodies: any[];
  printed: string;
  purgedUrls: string[];
}

interface RunSetup {
  env?: NodeJS.ProcessEnv;
  list?: unknown;
  release?: { status: number; body: unknown };
  releaseOnly?: boolean;
  notes?: string;
  failPut?: (key: string) => boolean;
  purgeFails?: boolean;
  releaseUnreached?: boolean;
}

async function run(fixture: Fixture, setup: RunSetup = {}): Promise<Run> {
  const result: Run = { exitCode: -1, steps: [], puts: new Map(), releaseBodies: [], printed: "", purgedUrls: [] };
  const manifestBytes = Buffer.from(JSON.stringify(fixture.published, null, 2));
  const bucket: PublishBucket = {
    put: async (key, body) => {
      if (setup.failPut?.(key)) throw new Error(`bucket refused ${key}`);
      result.steps.push(`put ${key}`);
      result.puts.set(key, body);
    },
    delete: async (key) => {
      result.steps.push(`delete ${key}`);
    },
  };
  const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const io: DistributeProfilesIo = {
    env: setup.env ?? { NEORADAR_STAFF_TOKEN: TOKEN, CF_API_TOKEN: "cf" },
    stdout: { write: (text: string) => (result.printed += text) },
    stderr: { write: (text: string) => (result.printed += text) },
    fetch: (async (url: string, init?: RequestInit) => {
      if (url === `${SERVER}/v1/vacc-packages`) {
        result.steps.push("list");
        return json(200, setup.list ?? { vaccs: [{ id: VACC, name: "Test", manifestUrl: MANIFEST_URL, version: null, profilesRevision: null }] });
      }
      if (url === MANIFEST_URL) {
        result.steps.push("manifest");
        return new Response(manifestBytes, { status: 200 });
      }
      if (url === `${SERVER}/v1/${VACC}/admin/package/releases`) {
        result.steps.push("release");
        if (setup.releaseUnreached) throw new Error(`connection reset (Bearer ${TOKEN})`);
        result.releaseBodies.push(JSON.parse(String(init?.body)));
        assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);
        const answer = setup.release ?? { status: 201, body: { id: 9, kind: "profiles", version: "2.3.0", profilesRevision: 8, manifestSha256: "x", notes: null, releasedAtUtc: "2026-12-04T12:00:01Z", releasedBy: "lfxx-staff" } };
        return json(answer.status, answer.body);
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as unknown as typeof fetch,
    openBucket: () => bucket,
    purge: async (options) => {
      if (setup.purgeFails) throw new Error("Cloudflare cache purge failed (HTTP 500)");
      result.steps.push("purge");
      result.purgedUrls.push(...options.urls);
      return options.urls.length;
    },
    now: () => NOW,
  };
  result.exitCode = await distributeProfiles(fixture.envDir, { vacc: VACC, server: SERVER, notes: setup.notes, releaseOnly: setup.releaseOnly }, io);
  return result;
}

const bucketSteps = (steps: string[]): string[] => steps.filter((step) => step.startsWith("put ") || step.startsWith("delete "));

async function withFixture(body: (fixture: Fixture) => Promise<void>): Promise<void> {
  const fixture = await makeFixture();
  try {
    await body(fixture);
  } finally {
    fs.rmSync(fixture.envDir, { recursive: true, force: true });
  }
}

test("distributeProfiles_ChangedAddedAndRemovedProfiles_UploadFilesThenManifestThenPurgeThenRecordTheRelease", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-a", "geo-b"], "DEFAULT"));
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_W.stp"), profile("LON_W", ["rma-1"]));
    fs.rmSync(path.join(fixture.packageDir, "profiles", "LON", "LON_N.stp"));

    const result = await run(fixture, { notes: "Paris ACC fix" });

    assert.equal(result.exitCode, 0, result.printed);
    assert.deepEqual(result.steps, [
      "list",
      "manifest",
      "put testvacc/files/profiles/LON/LON_W.stp",
      "put testvacc/files/profiles/LON/LON_S.stp",
      "put testvacc/manifest.json",
      "delete testvacc/files/profiles/LON/LON_N.stp",
      "purge",
      "release",
    ]);
    const uploaded = result.puts.get("testvacc/manifest.json")!;
    assert.deepEqual(result.releaseBodies, [{ kind: "profiles", version: "2.3.0", profilesRevision: 8, manifestSha256: sha256Hex(uploaded), notes: "Paris ACC fix" }]);

    const manifest = JSON.parse(uploaded.toString("utf-8"));
    assert.equal(manifest.updatedAt, NOW.toISOString());
    assert.equal(manifest.packageInfo.profilesRevision, 8);
    const { files: publishedFiles, profilesRevision: _r, ...publishedRest } = fixture.published.packageInfo;
    const { files: newFiles, profilesRevision: _n, ...newRest } = manifest.packageInfo;
    assert.deepEqual(newRest, publishedRest, "every packageInfo key but files and profilesRevision is unchanged");
    const outside = (files: { path: string }[]) => files.filter((file) => !file.path.startsWith("profiles/"));
    assert.deepEqual(outside(newFiles), outside(publishedFiles), "every file outside profiles/ is unchanged, its old spelling included");
    assert.deepEqual(
      newFiles.filter((file: { path: string }) => file.path.startsWith("profiles/")).map((file: { path: string }) => file.path),
      ["profiles/LON/LON_S.stp", "profiles/LON/LON_W.stp"]
    );
    assert.ok(result.purgedUrls.includes(MANIFEST_URL));
    assert.ok(result.purgedUrls.includes(`${BASE_URL}/files/profiles/LON/LON_S.stp`));
    assert.ok(result.purgedUrls.includes(`${BASE_URL}/files/profiles/LON/LON_N.stp`), "a removed file is purged too");
    assert.match(result.printed, /recorded the profiles release 2\.3\.0 revision 8/);
  }));

test("distributeProfiles_NothingChangedUnderProfiles_UploadsNothingAndPostsNoRelease", () =>
  withFixture(async (fixture) => {
    const result = await run(fixture);

    assert.equal(result.exitCode, 0, result.printed);
    assert.deepEqual(result.steps, ["list", "manifest"]);
    assert.match(result.printed, /Nothing changed under profiles\//);
  }));

test("distributeProfiles_ChangedFileOutsideProfiles_RefusesNamingItAndUploadsNothing", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "systems", "default", "labels.json"), '{"changed":true}');
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-b"]));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.ok(!result.steps.includes("release"));
    assert.match(result.printed, /changed systems\/default\/labels\.json/);
    assert.match(result.printed, /run distribute/);
  }));

test("distributeProfiles_FileAddedOutsideProfiles_Refuses", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "datasets", "new.json"), "{}");

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /added +datasets\/new\.json/);
  }));

test("distributeProfiles_FileRemovedOutsideProfiles_Refuses", () =>
  withFixture(async (fixture) => {
    fs.rmSync(path.join(fixture.packageDir, "datasets", "extra.geojson"));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /removed datasets\/extra\.geojson/);
  }));

test("distributeProfiles_ProfileNamesAMapItemNoLayerHolds_Refuses", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-a", "geo-gone"]));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /names map item geo-gone, which no map layer of the package holds/);
  }));

test("distributeProfiles_ProfileNamesAnItemWhoseLayerIsNotInMapLayers_Refuses", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_W.stp"), profile("LON_W", ["extra-1"]));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /names map item extra-1, whose layer datasets\/extra\.geojson is not in manifest\.json mapLayers/);
  }));

test("distributeProfiles_ProfileNamesASystemThePackageLacks_Refuses", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-a"], "nerc"));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /names system nerc, and the package has no systems\/nerc folder/);
  }));

test("distributeProfiles_PublishedVersionIsNotTheWorkingCopys_Refuses", () =>
  withFixture(async (fixture) => {
    fixture.published.packageInfo.version = "2.2.0";
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-b"]));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /published package is version 2\.2\.0 and the working copy is version 2\.3\.0/);
  }));

test("distributeProfiles_VaccWithoutAManifestUrl_RefusesBeforeReadingAnyManifest", () =>
  withFixture(async (fixture) => {
    const result = await run(fixture, { list: { vaccs: [{ id: "other", name: "Other", manifestUrl: "https://elsewhere/manifest.json" }] } });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(result.steps, ["list"]);
    assert.match(result.printed, /lists no manifest URL for testvacc/);
  }));

test("distributeProfiles_StaffTokenMissing_RefusesBeforeAnyRequest", () =>
  withFixture(async (fixture) => {
    const result = await run(fixture, { env: { CF_API_TOKEN: "cf" } });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(result.steps, []);
    assert.match(result.printed, /NEORADAR_STAFF_TOKEN is not set/);
  }));

test("distributeProfiles_ServerRefusesWith409_PrintsItsSentenceRedactedAndExitsNonZero", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-b"]));
    const sentence = `the manifest at ${MANIFEST_URL} is version 2.3.0 revision 7 (sha256 ab12), the release claims revision 8: the CDN may still serve the old copy`;

    const result = await run(fixture, { release: { status: 409, body: { code: "manifest_mismatch", error: `${sentence} (token ${TOKEN})` } } });

    assert.equal(result.exitCode, 1);
    assert.ok(result.printed.includes(sentence), result.printed);
    assert.match(result.printed, /code manifest_mismatch/);
    assert.match(result.printed, /upload is not undone/);
    assert.ok(!result.printed.includes(TOKEN), "the token is never printed");
    assert.ok(result.printed.includes("<redacted>"));
  }));

test("distributeProfiles_ReleaseOnly_PostsThePublishedManifestAsItIsAndUploadsNothing", () =>
  withFixture(async (fixture) => {
    const result = await run(fixture, { releaseOnly: true });

    assert.equal(result.exitCode, 0, result.printed);
    assert.deepEqual(result.steps, ["list", "manifest", "release"]);
    const publishedBytes = Buffer.from(JSON.stringify(fixture.published, null, 2));
    assert.deepEqual(result.releaseBodies, [{ kind: "profiles", version: "2.3.0", profilesRevision: 7, manifestSha256: sha256Hex(publishedBytes) }]);
  }));

test("guardProfilesPath_AnyPathOutsideProfiles_Throws", () => {
  assert.equal(guardProfilesPath("profiles\\LON\\LON_S.stp"), "profiles/LON/LON_S.stp");
  for (const outside of ["manifest.json", "datasets/geo.geojson", "profilesx/a.stp", "profiles/../manifest.json", "profiles/", "/profiles/a.stp", "profiles//a.stp"]) {
    assert.throws(() => guardProfilesPath(outside), OutsideProfilesError, outside);
  }
});

test("ProfilesDeltaTree_WriteOrRemoveOutsideProfiles_IsRefusedAndTheBucketIsNeverTouched", async () => {
  const touched: string[] = [];
  const bucket: PublishBucket = {
    put: async (key) => {
      touched.push(key);
    },
    delete: async (key) => {
      touched.push(key);
    },
  };
  const tree = new ProfilesDeltaTree(bucket, "testvacc", "no-cache");

  await assert.rejects(() => tree.write("datasets/geo.geojson", Buffer.from("x")), OutsideProfilesError);
  await assert.rejects(() => tree.remove("manifest.json"), OutsideProfilesError);
  await assert.rejects(() => tree.write("profiles/../systems/default/labels.json", Buffer.from("x")), OutsideProfilesError);
  assert.deepEqual(touched, []);

  await tree.write("profiles\\LON\\LON_S.stp", Buffer.from("x"));
  assert.deepEqual(touched, ["testvacc/files/profiles/LON/LON_S.stp"]);
});

const changeOneProfile = (fixture: Fixture): void =>
  fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_S.stp"), profile("LON_S", ["geo-b"]));

test("distributeProfiles_PublishConfigWritesElsewhereThanTheListedManifestUrl_RefusesBeforeAnyPutOrDelete", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);
    const config = JSON.parse(fs.readFileSync(path.join(fixture.envDir, "config.json"), "utf-8"));
    config.publish.baseUrl = "https://other.example.org/testvacc";
    fs.writeFileSync(path.join(fixture.envDir, "config.json"), JSON.stringify(config));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.ok(!result.steps.includes("release"));
    assert.match(result.printed, /https:\/\/other\.example\.org\/testvacc\/manifest\.json/);
  }));

test("distributeProfiles_PublishedEntryClimbingOutOfProfiles_IsRefusedBeforeAnythingIsUploaded", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);
    fixture.published.packageInfo.files.push({ path: "profiles/../systems/default/labels.json", size: 2, checksum: "x", isRequired: true });

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /profiles\/\.\.\/systems\/default\/labels\.json/);
  }));

for (const revision of ["7", 1.5, -1, null]) {
  test(`distributeProfiles_PublishedProfilesRevision${JSON.stringify(revision)}_IsRefused`, () =>
    withFixture(async (fixture) => {
      changeOneProfile(fixture);
      fixture.published.packageInfo.profilesRevision = revision;

      const result = await run(fixture);

      assert.equal(result.exitCode, 1);
      assert.deepEqual(bucketSteps(result.steps), []);
      assert.match(result.printed, /profilesRevision/);
    }));
}

test("distributeProfiles_ReleaseOnlyAtRevisionZero_SendsKindPackage", () =>
  withFixture(async (fixture) => {
    delete fixture.published.packageInfo.profilesRevision;

    const result = await run(fixture, { releaseOnly: true });

    assert.equal(result.exitCode, 0, result.printed);
    assert.equal(result.releaseBodies[0].kind, "package");
    assert.equal(result.releaseBodies[0].profilesRevision, 0);
  }));

test("distributeProfiles_LicensedDatabaseInThePackage_RefusesAndUploadsNothing", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);
    fs.writeFileSync(path.join(fixture.packageDir, "datasets", "airways.db"), "x");

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /licensed server-only database/);
  }));

test("distributeProfiles_UpperCaseStpExtension_IsCheckedForMapItemsToo", () =>
  withFixture(async (fixture) => {
    fs.writeFileSync(path.join(fixture.packageDir, "profiles", "LON", "LON_E.STP"), profile("LON_E", ["geo-gone"]));

    const result = await run(fixture);

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.match(result.printed, /LON_E\.STP names map item geo-gone/);
  }));

test("distributeProfiles_ReleaseCallUnreached_ExitsNonZeroWithTheTokenRedacted", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);

    const result = await run(fixture, { releaseUnreached: true });

    assert.equal(result.exitCode, 1);
    assert.match(result.printed, /failed before the server answered/);
    assert.match(result.printed, /upload is not undone/);
    assert.ok(!result.printed.includes(TOKEN), result.printed);
  }));

test("distributeProfiles_DeltaFilePutFails_ExitsNonZeroAndLeavesTheManifest", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);

    const result = await run(fixture, { failPut: (key) => key.includes("/files/") });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(bucketSteps(result.steps), []);
    assert.ok(!result.steps.includes("release"));
    assert.match(result.printed, /Uploading the profiles failed: bucket refused testvacc\/files\/profiles\/LON\/LON_S\.stp\. manifest\.json was not changed/);
  }));

test("distributeProfiles_ManifestPutFails_ExitsNonZeroAndRecordsNoRelease", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);

    const result = await run(fixture, { failPut: (key) => key.endsWith("manifest.json") });

    assert.equal(result.exitCode, 1);
    assert.ok(!result.steps.includes("release"));
    assert.ok(!result.steps.includes("purge"));
    assert.match(result.printed, /Uploading manifest\.json failed: bucket refused testvacc\/manifest\.json/);
  }));

test("distributeProfiles_PurgeFails_ExitsNonZeroAndRecordsNoRelease", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);

    const result = await run(fixture, { purgeFails: true });

    assert.equal(result.exitCode, 1);
    assert.ok(result.steps.includes("put testvacc/manifest.json"));
    assert.ok(!result.steps.includes("release"));
    assert.match(result.printed, /Cloudflare cache purge failed \(HTTP 500\)/);
    assert.match(result.printed, /--release-only/);
  }));

test("distributeProfiles_ServerAnswers400BadRequest_PrintsItsSentenceAndExitsNonZero", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);

    const result = await run(fixture, { release: { status: 400, body: { code: "bad_request", error: "the request body names an unknown key" } } });

    assert.equal(result.exitCode, 1);
    assert.match(result.printed, /HTTP 400, code bad_request: the request body names an unknown key/);
  }));

test("distributeProfiles_ServerAnswers409WithAReason_PrintsTheReasonAndTheSentence", () =>
  withFixture(async (fixture) => {
    changeOneProfile(fixture);

    const result = await run(fixture, { release: { status: 409, body: { code: "conflict", reason: "revision_mismatch", error: "the manifest is revision 7, the release claims revision 8" } } });

    assert.equal(result.exitCode, 1);
    assert.match(result.printed, /HTTP 409, code conflict \(revision_mismatch\): the manifest is revision 7, the release claims revision 8/);
  }));
