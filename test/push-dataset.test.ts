import test, { after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import { emitServerDataset, MAX_SERVER_DATASET_BYTES, preflightServerDataset, ServerDatasetNse, ServerDatasetRefusal } from "../src/helper/server-dataset";
import { PACKAGED_ATC_DATA_PATH } from "../src/commands/converter/atc-data-parser";
import { ATCData } from "../src/definitions/package-atc-data";
import { pushDataset, PushDatasetOptions } from "../src/commands/push-dataset";

const VACC = "testvacc";

// Whitespace inside the section proves the hash is over the embedded bytes, not a re-serialisation.
const ATC_DATA = `{ "positions": { "LON_CTR": { "frequency": "127.100" } },  "volumes": [ ] }`;
const NSE = `{"position":[],"procedure":[],"vor":[],"ndb":[],"fix":[],"airport":[]}`;

const sha256Hex = (value: string): string => crypto.createHash("sha256").update(value, "utf-8").digest("hex");

interface ArtifactParts {
  format?: unknown;
  formatVersion?: unknown;
  namespace?: string;
  atcData?: string;
  atcDataSha256?: string;
  omit?: string[];
}

function artifactText(parts: ArtifactParts = {}): string {
  const atcData = parts.atcData ?? ATC_DATA;
  const fields: [string, string][] = [
    ["format", JSON.stringify(parts.format ?? "neoradar-server-dataset")],
    ["formatVersion", JSON.stringify(parts.formatVersion ?? 1)],
    ["namespace", JSON.stringify(parts.namespace ?? VACC)],
    ["packageVersion", JSON.stringify("1.2.3")],
    ["generator", JSON.stringify("neoradar-cli/test")],
    ["generatedAt", JSON.stringify("2026-11-09T00:00:00.000Z")],
    ["atcDataSha256", JSON.stringify(parts.atcDataSha256 ?? sha256Hex(ATC_DATA))],
    ["nseSha256", JSON.stringify(sha256Hex(NSE))],
    ["areaActivation", "{}"],
    ["atcData", atcData],
    ["nse", NSE],
  ];
  const kept = fields.filter(([key]) => !(parts.omit ?? []).includes(key));
  return `{${kept.map(([key, value]) => `"${key}":${value}`).join(",")}}\n`;
}

function refusalOf(raw: Buffer, vacc = VACC): ServerDatasetRefusal {
  try {
    preflightServerDataset(raw, vacc);
  } catch (error) {
    assert.ok(error instanceof ServerDatasetRefusal, `expected a ServerDatasetRefusal, got ${String(error)}`);
    return error;
  }
  assert.fail("the preflight refused nothing");
}

test("the preflight passes the artifact convert writes and reads its envelope", () => {
  const envelope = preflightServerDataset(Buffer.from(artifactText()), VACC);

  assert.equal(envelope.namespace, VACC);
  assert.equal(envelope.packageVersion, "1.2.3");
  assert.equal(envelope.atcDataSha256, sha256Hex(ATC_DATA));
});

test("the preflight passes the server-dataset.json emitServerDataset writes", () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-push-"));
  fs.mkdirSync(path.join(envDir, "package", "datasets"), { recursive: true });
  fs.writeFileSync(path.join(envDir, "package", "manifest.json"), JSON.stringify({ name: "T", id: "T_1", version: "1.0.0", namespace: VACC, mapLayers: [] }));
  const atcData = { positions: { "LON_CTR": { frequency: "127.100" } } } as unknown as ATCData;
  fs.writeFileSync(path.join(envDir, PACKAGED_ATC_DATA_PATH), JSON.stringify(atcData));
  const nse: ServerDatasetNse = { position: [], procedure: [], vor: [], ndb: [], fix: [], airport: [] };

  const artifactPath = emitServerDataset(envDir, atcData, nse);

  assert.equal(preflightServerDataset(fs.readFileSync(artifactPath), VACC).namespace, VACC);
});

test("the preflight refuses a namespace that differs from --vacc in case or padding", () => {
  assert.equal(refusalOf(Buffer.from(artifactText({ namespace: "TESTVACC" }))).key, "namespace");
  assert.equal(refusalOf(Buffer.from(artifactText({ namespace: " testvacc " }))).key, "namespace");
});

test("the preflight refuses a top-level key that differs only in case, as the server would match it, naming the key", () => {
  const refusal = refusalOf(Buffer.from(artifactText().replace('"namespace":', '"Namespace":')));

  assert.equal(refusal.key, "Namespace");
  assert.match(refusal.message, /differs only in case from "namespace"/);
});

test("the preflight refuses a formatVersion written as 1.0, which the server refuses for an int", () => {
  const refusal = refusalOf(Buffer.from(artifactText().replace('"formatVersion":1,', '"formatVersion":1.0,')));

  assert.equal(refusal.key, "formatVersion");
});

test("the preflight refuses a namespace repeated in another case, which the server refuses", () => {
  const refusal = refusalOf(Buffer.from(artifactText().replace('"namespace":"testvacc",', '"namespace":"testvacc","NAMESPACE":"egxx",')));

  assert.equal(refusal.key, "NAMESPACE");
});

test("the preflight refuses a top-level key the server does not read", () => {
  assert.equal(refusalOf(Buffer.from(artifactText().replace('"nse":', '"extra":1,"nse":'))).key, "extra");
});

test("the preflight refuses malformed JSON", () => {
  const refusal = refusalOf(Buffer.from(artifactText().slice(0, 40)));

  assert.equal(refusal.key, "json");
  assert.match(refusal.message, /^malformed artifact: /);
});

test("the preflight refuses a top level that is not an object", () => {
  assert.equal(refusalOf(Buffer.from("[1,2]")).key, "json");
});

test("the preflight refuses a wrong formatVersion, naming it", () => {
  const refusal = refusalOf(Buffer.from(artifactText({ formatVersion: 2 })));

  assert.equal(refusal.key, "formatVersion");
  assert.match(refusal.message, /expected a "neoradar-server-dataset" formatVersion 1 artifact, got format "neoradar-server-dataset" formatVersion 2/);
});

test("the preflight refuses a wrong format, naming it", () => {
  assert.equal(refusalOf(Buffer.from(artifactText({ format: "something-else" }))).key, "format");
});

test("the preflight refuses an artifact for another vAcc, naming both", () => {
  const refusal = refusalOf(Buffer.from(artifactText({ namespace: "othervacc" })));

  assert.equal(refusal.key, "namespace");
  assert.match(refusal.message, /artifact namespace "othervacc" does not match the vAcc scope "testvacc"/);
});

test("the preflight refuses tampered atcData, naming atcDataSha256", () => {
  const refusal = refusalOf(Buffer.from(artifactText({ atcData: ATC_DATA.replace("127.100", "127.105") })));

  assert.equal(refusal.key, "atcDataSha256");
  assert.match(refusal.message, /atcData does not match its atcDataSha256/);
  assert.match(refusal.message, new RegExp(`declared ${sha256Hex(ATC_DATA)}`));
});

test("the preflight refuses an artifact with no atcDataSha256 as an older CLI's", () => {
  const refusal = refusalOf(Buffer.from(artifactText({ omit: ["atcDataSha256"] })));

  assert.equal(refusal.key, "atcDataSha256");
  assert.match(refusal.message, /carries no atcDataSha256/);
});

test("the preflight refuses an artifact missing its embedded atcData or nse", () => {
  assert.equal(refusalOf(Buffer.from(artifactText({ omit: ["atcData"] }))).key, "atcData");
  assert.equal(refusalOf(Buffer.from(artifactText({ omit: ["nse"] }))).key, "nse");
});

test("the preflight refuses an artifact over 64 MB before parsing it", () => {
  const refusal = refusalOf(Buffer.alloc(MAX_SERVER_DATASET_BYTES + 1, 0x20));

  assert.equal(refusal.key, "size");
  assert.match(refusal.message, /exceeds the 64MB limit/);
});

test("the preflight passes an artifact of exactly 64 MB", () => {
  const text = artifactText();
  const raw = Buffer.alloc(MAX_SERVER_DATASET_BYTES, 0x20);
  raw.write(text, 0, "utf-8");

  assert.doesNotThrow(() => preflightServerDataset(raw, VACC));
});

// The command against a local fake server.

const TOKEN = "s3cr3t-staff-token-0123456789";

interface RecordedRequest {
  method: string;
  url: string;
  authorization: string | undefined;
  body: Buffer;
}

interface FakeAnswer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type FakeRoutes = Record<string, (request: RecordedRequest) => FakeAnswer>;

const STAGED_VIEW = {
  staged: {
    stagedId: "5f1c0de5aa",
    baseConfigVersion: "7",
    meta: {
      namespace: VACC,
      packageVersion: "1.2.3",
      generator: "neoradar-cli/test",
      generatedAt: "2026-11-09T00:00:00.000Z",
      atcDataSha256: sha256Hex(ATC_DATA),
      areaActivationSources: {},
      referenceData: {},
    },
    warnings: [
      "sector LON_S volume V1 skipped: no polygon",
      "nseSha256 does not match the embedded content; the upload may differ from what the CLI generated",
    ],
    createdAt: "2026-11-09T12:00:00Z",
    createdBy: "staff:1234-dev",
    collections: { copx: 2, nseWaypoints: 40, procedures: 15, sectors: 3, squawkRanges: 0 },
    diff: {
      altimetry: { added: 0, removed: 0, changed: 0, items: [], truncated: false },
      areaActivation: { added: 1, removed: 0, changed: 0, items: [{ key: "aupUrl", kind: "added", detail: "https://aup.example/feed" }], truncated: false },
      copx: {
        added: 1,
        removed: 1,
        changed: 0,
        items: [
          { key: "LAM ARR (any -> any)", kind: "added" },
          { key: "BIG DEP (any -> any)", kind: "removed" },
        ],
        truncated: false,
      },
      holds: { added: 0, removed: 0, changed: 0, items: [], truncated: false },
      nseWaypoints: {
        added: 12,
        removed: 0,
        changed: 0,
        items: Array.from({ length: 12 }, (_, index) => ({ key: `fix:WPT${String(index).padStart(2, "0")}`, kind: "added" })),
        truncated: false,
      },
      pathRules: { added: 0, removed: 0, changed: 1, items: [{ key: "pathRules", kind: "changed" }], truncated: false },
      procedures: { added: 0, removed: 0, changed: 0, items: [], truncated: false },
      runwayPreferences: { added: 1, removed: 0, changed: 0, items: [{ key: "runwayPreferences", kind: "added" }], truncated: false },
      sectors: { added: 0, removed: 0, changed: 1, items: [{ key: "LON_S", kind: "changed", detail: "owners, volumes" }], truncated: false },
      squawkRanges: { added: 0, removed: 0, changed: 0, items: [], truncated: false },
    },
  },
};

const HAPPY_ROUTES: FakeRoutes = {
  [`POST /v1/${VACC}/admin/datasets/stage`]: () => ({ status: 200, body: STAGED_VIEW }),
  [`GET /v1/${VACC}/admin/datasets/staged`]: () => ({ status: 200, body: STAGED_VIEW }),
  [`DELETE /v1/${VACC}/admin/datasets/staged`]: () => ({ status: 204 }),
  [`POST /v1/${VACC}/admin/datasets/publish`]: () => ({ status: 200, body: { version: 8 } }),
};

const openServers: http.Server[] = [];
after(() => {
  for (const server of openServers) server.close();
});

async function startFakeServer(routes: FakeRoutes): Promise<{ url: string; requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const request: RecordedRequest = { method: req.method ?? "", url: req.url ?? "", authorization: req.headers.authorization, body: Buffer.concat(chunks) };
      requests.push(request);
      const route = routes[`${request.method} ${request.url}`];
      const answer = route ? route(request) : { status: 404, body: { error: "404 page not found", code: "not_found" } };
      res.writeHead(answer.status, { "content-type": "application/json", ...(answer.headers ?? {}) });
      res.end(answer.body === undefined ? undefined : JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  openServers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

function writeArtifact(text: string = artifactText()): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-push-"));
  const file = path.join(dir, "server-dataset.json");
  fs.writeFileSync(file, text);
  return file;
}

const MISSING_FILE = path.join(os.tmpdir(), "no-such-dir-neoradar", "server-dataset.json");

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  options: Partial<PushDatasetOptions> & { server: string },
  answer?: string,
  env: NodeJS.ProcessEnv = { NEORADAR_STAFF_TOKEN: TOKEN }
): Promise<RunResult> {
  let stdout = "";
  let stderr = "";
  const code = await pushDataset(
    { vacc: VACC, path: options.path ?? writeArtifact(), ...options },
    {
      env,
      stdin: Readable.from(answer === undefined ? [] : [`${answer}\n`]),
      stdout: { write: (text: string) => (stdout += text) },
      stderr: { write: (text: string) => (stderr += text) },
      fetch: globalThis.fetch,
    }
  );
  assert.ok(!stdout.includes(TOKEN), "the token was printed to stdout");
  assert.ok(!stderr.includes(TOKEN), "the token was printed to stderr");
  return { code, stdout, stderr };
}

const publishes = (requests: RecordedRequest[]) => requests.filter((request) => request.url.endsWith("/datasets/publish"));
const stages = (requests: RecordedRequest[]) => requests.filter((request) => request.url.endsWith("/datasets/stage"));

test("push-dataset without NEORADAR_STAFF_TOKEN exits non-zero before reading the file", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url, path: MISSING_FILE }, VACC, {});

  assert.equal(result.code, 1);
  assert.match(result.stderr, /NEORADAR_STAFF_TOKEN is not set/);
  assert.doesNotMatch(result.stderr, /no-such-dir-neoradar/);
  assert.equal(fake.requests.length, 0);
});

test("push-dataset with a blank NEORADAR_STAFF_TOKEN exits non-zero and sends nothing", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url }, VACC, { NEORADAR_STAFF_TOKEN: "  " });

  assert.equal(result.code, 1);
  assert.match(result.stderr, /NEORADAR_STAFF_TOKEN is not set/);
  assert.equal(fake.requests.length, 0);
});

const PREFLIGHT_CASES: { name: string; key: string; file: () => string }[] = [
  { name: "a wrong namespace", key: "namespace", file: () => writeArtifact(artifactText({ namespace: "othervacc" })) },
  { name: "tampered atcData", key: "atcDataSha256", file: () => writeArtifact(artifactText({ atcData: ATC_DATA.replace("127.100", "127.105") })) },
  { name: "a wrong formatVersion", key: "formatVersion", file: () => writeArtifact(artifactText({ formatVersion: 2 })) },
  { name: "malformed JSON", key: "json", file: () => writeArtifact(`{"format": `) },
  {
    name: "a file over 64 MB",
    key: "size",
    file: () => {
      const file = writeArtifact();
      fs.truncateSync(file, MAX_SERVER_DATASET_BYTES + 1);
      return file;
    },
  },
];

for (const preflightCase of PREFLIGHT_CASES) {
  test(`push-dataset refuses ${preflightCase.name} before any request, naming ${preflightCase.key}`, async () => {
    const fake = await startFakeServer(HAPPY_ROUTES);

    const result = await run({ server: fake.url, path: preflightCase.file() }, VACC);

    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(`Refused before upload (${preflightCase.key})`), result.stderr);
    assert.equal(fake.requests.length, 0);
  });
}

test("push-dataset stages, then publishes exactly the reviewed stagedId and base when the vAcc id is typed", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);
  const artifactPath = writeArtifact();

  const result = await run({ server: fake.url, path: artifactPath }, VACC);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(fake.requests.length, 2);
  const [stage, publish] = fake.requests;
  assert.equal(stage.method, "POST");
  assert.equal(stage.url, `/v1/${VACC}/admin/datasets/stage`);
  assert.equal(stage.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(stage.body, fs.readFileSync(artifactPath));
  assert.equal(publish.method, "POST");
  assert.equal(publish.url, `/v1/${VACC}/admin/datasets/publish`);
  assert.equal(publish.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(publish.body.toString("utf-8")), { stagedId: "5f1c0de5aa", baseConfigVersion: "7" });
  assert.match(result.stdout, /Published testvacc configVersion 8/);
});

test("push-dataset prints every collection's counts, its first items, every per-key change and every warning", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const { stdout } = await run({ server: fake.url, stageOnly: true });

  assert.match(stdout, /sectors\s+3 staged: 0 added, 0 removed, 1 changed/);
  assert.match(stdout, /~ LON_S: owners, volumes/);
  assert.match(stdout, /copx\s+2 staged: 1 added, 1 removed, 0 changed/);
  assert.match(stdout, /\+ LAM ARR \(any -> any\)/);
  assert.match(stdout, /- BIG DEP \(any -> any\)/);
  assert.match(stdout, /\+ fix:WPT09/);
  assert.doesNotMatch(stdout, /fix:WPT10/);
  assert.match(stdout, /\.\.\. and 2 more/);
  assert.match(stdout, /pathRules\s+changed/);
  assert.match(stdout, /runwayPreferences\s+added/);
  assert.match(stdout, /holds\s+unchanged/);
  assert.match(stdout, /areaActivation\s+aupUrl added: https:\/\/aup\.example\/feed/);
  for (const warning of STAGED_VIEW.staged.warnings) assert.ok(stdout.includes(warning), `warning missing: ${warning}`);
  assert.match(stdout, /diffed against configVersion 7/);
});

test("push-dataset leaves the dataset staged and sends no publish when anything but the vAcc id is typed", async () => {
  for (const answer of ["yes", "TESTVACC", "", undefined]) {
    const fake = await startFakeServer(HAPPY_ROUTES);

    const result = await run({ server: fake.url }, answer);

    assert.equal(result.code, 1, `answer ${JSON.stringify(answer)}`);
    assert.match(result.stderr, /left staged/);
    assert.equal(stages(fake.requests).length, 1);
    assert.equal(publishes(fake.requests).length, 0);
  }
});

test("push-dataset --stage-only sends no publish and says how a reviewer continues", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url, stageOnly: true }, VACC);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(stages(fake.requests).length, 1);
  assert.equal(publishes(fake.requests).length, 0);
  assert.match(result.stdout, /push-dataset --review --vacc testvacc --server /);
});

test("push-dataset --review sends no stage, reviews the staged dataset and publishes it", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url, review: true, path: MISSING_FILE }, VACC);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(stages(fake.requests).length, 0);
  assert.equal(fake.requests[0].method, "GET");
  assert.equal(fake.requests[0].url, `/v1/${VACC}/admin/datasets/staged`);
  assert.equal(fake.requests[0].authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(publishes(fake.requests)[0].body.toString("utf-8")), { stagedId: "5f1c0de5aa", baseConfigVersion: "7" });
});

test("push-dataset --review with nothing staged says so and exits non-zero", async () => {
  const fake = await startFakeServer({
    [`GET /v1/${VACC}/admin/datasets/staged`]: () => ({ status: 404, body: { error: "nothing is staged for this vAcc", code: "not_found" } }),
  });

  const result = await run({ server: fake.url, review: true }, VACC);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /nothing is staged for testvacc/);
});

test("push-dataset --discard deletes the staged dataset and uploads nothing", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url, discard: true, path: MISSING_FILE });

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(
    fake.requests.map((request) => `${request.method} ${request.url} ${request.authorization}`),
    [`DELETE /v1/${VACC}/admin/datasets/staged Bearer ${TOKEN}`]
  );
});

test("push-dataset prints a stage refusal with its status, code and message and exits non-zero", async () => {
  const message = "the artifact's pathRules are refused (bad); correct the vAcc's pathRules file and convert again";
  const fake = await startFakeServer({
    [`POST /v1/${VACC}/admin/datasets/stage`]: () => ({ status: 400, body: { error: message, code: "validation_failed" } }),
  });

  const result = await run({ server: fake.url }, VACC);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /HTTP 400/);
  assert.match(result.stderr, /validation_failed/);
  assert.ok(result.stderr.includes(message));
  assert.equal(publishes(fake.requests).length, 0);
});

const REFUSAL_HINTS: { status: number; code: string; headers?: Record<string, string>; hint: RegExp }[] = [
  { status: 401, code: "auth_failed", hint: /the token is missing, revoked, or not for testvacc/ },
  { status: 403, code: "forbidden", hint: /the token is missing, revoked, or not for testvacc/ },
  { status: 404, code: "unknown_vacc", hint: /the server does not serve testvacc/ },
  { status: 413, code: "validation_failed", hint: /64 MB/ },
  { status: 429, code: "rate_limited", headers: { "retry-after": "1200" }, hint: /Retry-After: 1200/ },
];

for (const refusal of REFUSAL_HINTS) {
  test(`push-dataset explains a stage ${refusal.status} ${refusal.code}`, async () => {
    const fake = await startFakeServer({
      [`POST /v1/${VACC}/admin/datasets/stage`]: () => ({ status: refusal.status, body: { error: "refused", code: refusal.code }, headers: refusal.headers }),
    });

    const result = await run({ server: fake.url }, VACC);

    assert.equal(result.code, 1);
    assert.match(result.stderr, new RegExp(`HTTP ${refusal.status}`));
    assert.match(result.stderr, new RegExp(refusal.code));
    assert.match(result.stderr, refusal.hint);
    assert.equal(fake.requests.length, 1);
  });
}

test("push-dataset prints how to re-review when the publish answers 409", async () => {
  const fake = await startFakeServer({
    ...HAPPY_ROUTES,
    [`POST /v1/${VACC}/admin/datasets/publish`]: () => ({
      status: 409,
      body: { error: "the head moved since this diff was computed; fetch the staged dataset and review again", code: "conflict" },
    }),
  });

  const result = await run({ server: fake.url }, VACC);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /HTTP 409/);
  assert.match(result.stderr, /conflict/);
  assert.match(result.stderr, /push-dataset --review --vacc testvacc --server /);
});

test("push-dataset says a stage that failed on the network may or may not have landed", async () => {
  const closed = http.createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const deadUrl = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => closed.close(() => resolve()));

  const result = await run({ server: deadUrl }, VACC);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /may or may not have landed/);
  assert.match(result.stderr, /push-dataset --review/);
});

test("push-dataset never prints the token, even when a refusal echoes it", async () => {
  const fake = await startFakeServer({
    [`POST /v1/${VACC}/admin/datasets/stage`]: (request) => ({ status: 401, body: { error: `bad ${request.authorization}`, code: "auth_failed" } }),
  });

  const result = await run({ server: fake.url }, VACC);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /HTTP 401/);
});

for (const vacc of ["EBBU", "TestVacc", " testvacc", "testvacc ", "", "1abc", "a", "toolongvacc", "test-vacc", "tést"]) {
  test(`push-dataset refuses --vacc ${JSON.stringify(vacc)} that is not a canonical vAcc id before reading the file or sending anything`, async () => {
    const fake = await startFakeServer(HAPPY_ROUTES);

    const result = await run({ server: fake.url, vacc, path: MISSING_FILE }, vacc);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /--vacc/);
    assert.doesNotMatch(result.stderr, /no-such-dir-neoradar/);
    assert.equal(fake.requests.length, 0);
  });
}

test("push-dataset refuses a non-canonical --vacc for --review and --discard, and before the token is checked", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  assert.equal((await run({ server: fake.url, vacc: "EBBU", review: true }, "EBBU")).code, 1);
  assert.equal((await run({ server: fake.url, vacc: "EBBU", discard: true }, "EBBU")).code, 1);
  assert.match((await run({ server: fake.url, vacc: "EBBU" }, "EBBU", {})).stderr, /--vacc/);
  assert.equal(fake.requests.length, 0);
});

test("push-dataset does not stage an artifact whose namespace differs from --vacc in case", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url, path: writeArtifact(artifactText({ namespace: "TestVacc" })) }, VACC);

  assert.equal(result.code, 1);
  assert.ok(result.stderr.includes("Refused before upload (namespace)"), result.stderr);
  assert.equal(fake.requests.length, 0);
});

test("push-dataset refuses a server that is not an http or https URL before reading the file", async () => {
  const result = await run({ server: "ftp://example.org", path: MISSING_FILE }, VACC);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /--server/);
  assert.doesNotMatch(result.stderr, /no-such-dir-neoradar/);
});

test("push-dataset refuses --review with --stage-only", async () => {
  const fake = await startFakeServer(HAPPY_ROUTES);

  const result = await run({ server: fake.url, review: true, stageOnly: true }, VACC);

  assert.equal(result.code, 1);
  assert.equal(fake.requests.length, 0);
});
