import crypto from "crypto";
import fs from "fs";
import path from "path";
import versionInfo from "../version.json";
import { ATCData } from "../definitions/package-atc-data";
import { NseNavaid, PackageAtcPosition, PackageManifest, PackageProcedure } from "../definitions/package-defs";
import { PACKAGED_ATC_DATA_PATH } from "../commands/converter/atc-data-parser";
import { PATH_RULES_FILENAME, readPathRules } from "./path-rules";
import { readRunwayPreferences, RUNWAY_PREFERENCES_FILENAME } from "./runway-preferences";
import { readReferenceData } from "./reference-data";
import { logReferenceDataWarning } from "./logger";
import { assertSafeNamespace } from "./path-safety";

export { PATH_RULES_FILENAME, RUNWAY_PREFERENCES_FILENAME };

// Spec ruling P6 (2026-08-22 admin panel design): the artifact carries RAW importer
// inputs; the Go server does all geometry resolution. No runway section, no mapItemsIndex.
export interface ServerDatasetNse {
  position: PackageAtcPosition[];
  procedure: PackageProcedure[];
  vor: NseNavaid[];
  ndb: NseNavaid[];
  fix: NseNavaid[];
  airport: NseNavaid[];
}

// TopSkySettings' HTTP_AUP_URL, which the server polls for the vAcc.
export interface AreaActivationSources {
  aupUrl?: string;
}

export const SERVER_DATASET_FILENAME = "server-dataset.json";

export interface ServerDatasetSpinner {
  succeed(text?: string): unknown;
  fail(text?: string): unknown;
}

// The one hash of a dataset section, for emitting and for the push preflight alike.
export const sha256Hex = (value: string | Buffer): string => crypto.createHash("sha256").update(value).digest("hex");

// SHA-256 of the packaged atc-data.json exactly as it sits on disk, the bytes a client loads.
export function packagedAtcDataSha256(packageEnvironmentPath: string): string {
  return sha256Hex(fs.readFileSync(path.join(packageEnvironmentPath, PACKAGED_ATC_DATA_PATH)));
}

// The reason a data/ file beside the package is refused, or undefined when there is none or each is read; nothing is written.
export function refusedReferenceData(packageEnvironmentPath: string): string | undefined {
  try {
    readReferenceData(packageEnvironmentPath);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// The reason a pathRules file beside the package is refused, or undefined when there is none or it is read; nothing is written.
export function refusedPathRules(packageEnvironmentPath: string): string | undefined {
  if (!fs.existsSync(path.join(packageEnvironmentPath, PATH_RULES_FILENAME))) return undefined;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageEnvironmentPath, "package", "manifest.json"), "utf-8")) as PackageManifest;
    readPathRules(packageEnvironmentPath, manifest.namespace);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// The reason a runwayPreferences file beside the package is refused, or undefined when there is none or it is read; nothing is written.
export function refusedRunwayPreferences(packageEnvironmentPath: string): string | undefined {
  if (!fs.existsSync(path.join(packageEnvironmentPath, RUNWAY_PREFERENCES_FILENAME))) return undefined;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageEnvironmentPath, "package", "manifest.json"), "utf-8")) as PackageManifest;
    readRunwayPreferences(packageEnvironmentPath, manifest.namespace);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function emitServerDataset(
  packageEnvironmentPath: string,
  atcData: ATCData,
  nse: ServerDatasetNse,
  areaSources: AreaActivationSources = {}
): string {
  const manifestPath = path.join(packageEnvironmentPath, "package", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as PackageManifest;
  assertSafeNamespace(manifest.namespace, "manifest.json namespace");

  const pathRulesJson = readPathRules(packageEnvironmentPath, manifest.namespace);
  const runwayPreferencesJson = readRunwayPreferences(packageEnvironmentPath, manifest.namespace);
  const referenceData = readReferenceData(packageEnvironmentPath);

  const atcDataJson = JSON.stringify(atcData);
  const nseJson = JSON.stringify(nse);
  const atcDataSha256 = sha256Hex(atcDataJson);

  const packagedSha256 = packagedAtcDataSha256(packageEnvironmentPath);
  if (packagedSha256 !== atcDataSha256) {
    throw new Error(
      `atcDataSha256 ${atcDataSha256} does not match the packaged ${PACKAGED_ATC_DATA_PATH} (${packagedSha256}); ` +
        `${SERVER_DATASET_FILENAME} was not written`
    );
  }

  const envelope = {
    format: "neoradar-server-dataset",
    formatVersion: 1,
    namespace: manifest.namespace,
    packageVersion: manifest.version,
    generator: `neoradar-cli/${versionInfo.version}`,
    generatedAt: new Date().toISOString(),
    atcDataSha256,
    nseSha256: sha256Hex(nseJson),
    areaActivation: areaSources,
  };

  // Splice the pre-stringified sections in verbatim so the embedded bytes are exactly
  // the ones hashed above (no canonicalization drift between hash and embed).
  const head = JSON.stringify(envelope);
  const pathRules = pathRulesJson === undefined ? "" : `,"pathRules":${pathRulesJson}`;
  const runwayPreferences = runwayPreferencesJson === undefined ? "" : `,"runwayPreferences":${runwayPreferencesJson}`;
  const holds = referenceData.holds === undefined ? "" : `,"holds":${referenceData.holds}`;
  const altimetry = referenceData.altimetry === undefined ? "" : `,"altimetry":${referenceData.altimetry}`;
  const artifact = `${head.slice(0, -1)}${pathRules}${runwayPreferences}${holds}${altimetry},"atcData":${atcDataJson},"nse":${nseJson}}`;

  // Next to the package root, never inside datasets/: server-only, must not ship in the package.
  const outputPath = path.join(packageEnvironmentPath, SERVER_DATASET_FILENAME);
  fs.writeFileSync(outputPath, artifact, "utf-8");
  for (const warning of referenceData.warnings) logReferenceDataWarning(warning.file, warning.message);
  return outputPath;
}

// The convert's dataset step: a failed write fails the run (exit code 1) and returns false.
export function runServerDatasetStep(
  packageEnvironmentPath: string,
  atcData: ATCData,
  nse: ServerDatasetNse,
  spinner: ServerDatasetSpinner,
  areaSources: AreaActivationSources = {}
): boolean {
  try {
    const artifactPath = emitServerDataset(packageEnvironmentPath, atcData, nse, areaSources);
    spinner.succeed(`Server dataset artifact written to ${artifactPath}`);
    return true;
  } catch (error) {
    spinner.fail(`Failed to write server dataset artifact, conversion failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return false;
  }
}

// The stage route's request body limit; a body of exactly this many bytes is accepted.
export const MAX_SERVER_DATASET_BYTES = 64 << 20;

const SERVER_DATASET_FORMAT = "neoradar-server-dataset";
const SERVER_DATASET_FORMAT_VERSION = 1;

// Every top-level key the server's readDataset decodes; it refuses any other, and matches these without regard to case.
const SERVER_DATASET_KEYS = [
  "format",
  "formatVersion",
  "namespace",
  "packageVersion",
  "generator",
  "generatedAt",
  "atcDataSha256",
  "nseSha256",
  "areaActivation",
  "pathRules",
  "runwayPreferences",
  "holds",
  "altimetry",
  "atcData",
  "nse",
];

// A server-dataset refused before upload; key names the envelope key at fault ("size" and "json" for the file as a whole).
export class ServerDatasetRefusal extends Error {
  constructor(
    readonly key: string,
    message: string
  ) {
    super(message);
    this.name = "ServerDatasetRefusal";
  }
}

export interface ServerDatasetEnvelope {
  namespace: string;
  packageVersion: string;
  generator: string;
  atcDataSha256: string;
}

export function refuseOversizedServerDataset(size: number): void {
  if (size > MAX_SERVER_DATASET_BYTES) {
    throw new ServerDatasetRefusal("size", `artifact exceeds the ${MAX_SERVER_DATASET_BYTES >> 20}MB limit (${size} bytes)`);
  }
}

// The envelope checks the server's readDataset makes first, worded as it words them; the server re-checks everything.
export function preflightServerDataset(raw: Buffer, vacc: string): ServerDatasetEnvelope {
  refuseOversizedServerDataset(raw.length);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf-8"));
  } catch (error) {
    throw new ServerDatasetRefusal("json", `malformed artifact: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ServerDatasetRefusal("json", "malformed artifact: the top level is not a JSON object");
  }
  const artifact = parsed as Record<string, unknown>;

  const sections = topLevelValueSpans(raw);
  for (const key of sections.keys()) refuseUnreadKey(key);

  const formatVersionToken = sections.has("formatVersion") ? raw.toString("utf-8", ...sections.get("formatVersion")!) : "0";
  if (artifact.format !== SERVER_DATASET_FORMAT || formatVersionToken !== String(SERVER_DATASET_FORMAT_VERSION)) {
    throw new ServerDatasetRefusal(
      artifact.format !== SERVER_DATASET_FORMAT ? "format" : "formatVersion",
      `expected a ${JSON.stringify(SERVER_DATASET_FORMAT)} formatVersion ${SERVER_DATASET_FORMAT_VERSION} artifact, ` +
        `got format ${JSON.stringify(artifact.format ?? "")} formatVersion ${formatVersionToken}`
    );
  }

  const namespace = typeof artifact.namespace === "string" ? artifact.namespace : "";
  if (namespace !== vacc) {
    throw new ServerDatasetRefusal(
      "namespace",
      `artifact namespace ${JSON.stringify(namespace)} does not match the vAcc scope ${JSON.stringify(vacc)}; ` +
        "regenerate the artifact for this vAcc or upload it to its own scope"
    );
  }

  for (const key of ["atcData", "nse"]) {
    if (!sections.has(key)) {
      throw new ServerDatasetRefusal(key, "artifact is missing its embedded atcData or nse section");
    }
  }

  const declared = typeof artifact.atcDataSha256 === "string" ? artifact.atcDataSha256 : "";
  if (declared === "") {
    throw new ServerDatasetRefusal(
      "atcDataSha256",
      "the artifact carries no atcDataSha256, so it was made by an older neoradar-cli; " +
        "convert the sector file again with the current neoradar-cli and upload its server-dataset.json"
    );
  }
  const [start, end] = sections.get("atcData")!;
  const embedded = sha256Hex(raw.subarray(start, end));
  if (embedded !== declared) {
    throw new ServerDatasetRefusal(
      "atcDataSha256",
      `the artifact's atcData does not match its atcDataSha256, so it is not the server-dataset.json neoradar-cli wrote ` +
        `(declared ${declared}, embedded ${embedded}); upload that file unchanged, or convert the sector file again`
    );
  }

  return {
    namespace,
    packageVersion: typeof artifact.packageVersion === "string" ? artifact.packageVersion : "",
    generator: typeof artifact.generator === "string" ? artifact.generator : "",
    atcDataSha256: declared,
  };
}

function refuseUnreadKey(key: string): void {
  if (SERVER_DATASET_KEYS.includes(key)) return;
  const read = SERVER_DATASET_KEYS.find((candidate) => candidate.toLowerCase() === key.toLowerCase());
  throw new ServerDatasetRefusal(
    key,
    read === undefined
      ? `the artifact has a key ${JSON.stringify(key)} that the server does not read`
      : `the artifact's key ${JSON.stringify(key)} differs only in case from ${JSON.stringify(read)}, which the server would also match; use the key exactly as neoradar-cli writes it`
  );
}

const isJsonSpace = (byte: number): boolean => byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;

function skipJsonSpace(raw: Buffer, index: number): number {
  while (index < raw.length && isJsonSpace(raw[index])) index++;
  return index;
}

// index is at the opening quote; returns the index just past the closing one.
function endOfJsonString(raw: Buffer, index: number): number {
  index++;
  while (raw[index] !== 0x22) index += raw[index] === 0x5c ? 2 : 1;
  return index + 1;
}

function endOfJsonValue(raw: Buffer, index: number): number {
  const first = raw[index];
  if (first === 0x22) return endOfJsonString(raw, index);
  if (first === 0x7b || first === 0x5b) {
    let depth = 0;
    for (;;) {
      const byte = raw[index];
      if (byte === 0x22) {
        index = endOfJsonString(raw, index);
        continue;
      }
      if (byte === 0x7b || byte === 0x5b) depth++;
      else if ((byte === 0x7d || byte === 0x5d) && --depth === 0) return index + 1;
      index++;
    }
  }
  while (index < raw.length && !isJsonSpace(raw[index]) && raw[index] !== 0x2c && raw[index] !== 0x7d) index++;
  return index;
}

// The byte span of each top-level value of a document JSON.parse has accepted, as Go's json.RawMessage holds it:
// the value's own bytes, surrounding whitespace excluded, the last of a repeated key kept.
function topLevelValueSpans(raw: Buffer): Map<string, [number, number]> {
  const spans = new Map<string, [number, number]>();
  let index = skipJsonSpace(raw, 0) + 1;
  index = skipJsonSpace(raw, index);
  while (raw[index] === 0x22) {
    const keyEnd = endOfJsonString(raw, index);
    const key = JSON.parse(raw.toString("utf-8", index, keyEnd)) as string;
    const valueStart = skipJsonSpace(raw, skipJsonSpace(raw, keyEnd) + 1);
    const valueEnd = endOfJsonValue(raw, valueStart);
    spans.set(key, [valueStart, valueEnd]);
    index = skipJsonSpace(raw, valueEnd);
    if (raw[index] !== 0x2c) break;
    index = skipJsonSpace(raw, index + 1);
  }
  return spans;
}
