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

const sha256Hex = (value: string | Buffer): string => crypto.createHash("sha256").update(value).digest("hex");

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
