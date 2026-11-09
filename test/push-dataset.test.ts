import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { emitServerDataset, MAX_SERVER_DATASET_BYTES, preflightServerDataset, ServerDatasetNse, ServerDatasetRefusal } from "../src/helper/server-dataset";
import { PACKAGED_ATC_DATA_PATH } from "../src/commands/converter/atc-data-parser";
import { ATCData } from "../src/definitions/package-atc-data";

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

test("the preflight matches the namespace as the server does, trimmed and in any case", () => {
  assert.doesNotThrow(() => preflightServerDataset(Buffer.from(artifactText({ namespace: " TestVacc " })), VACC));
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
