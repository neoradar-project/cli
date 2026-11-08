"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SERVER_DATASET_FILENAME = exports.RUNWAY_PREFERENCES_FILENAME = exports.PATH_RULES_FILENAME = void 0;
exports.packagedAtcDataSha256 = packagedAtcDataSha256;
exports.refusedReferenceData = refusedReferenceData;
exports.refusedPathRules = refusedPathRules;
exports.refusedRunwayPreferences = refusedRunwayPreferences;
exports.emitServerDataset = emitServerDataset;
exports.runServerDatasetStep = runServerDatasetStep;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const version_json_1 = __importDefault(require("../version.json"));
const atc_data_parser_1 = require("../commands/converter/atc-data-parser");
const path_rules_1 = require("./path-rules");
Object.defineProperty(exports, "PATH_RULES_FILENAME", { enumerable: true, get: function () { return path_rules_1.PATH_RULES_FILENAME; } });
const runway_preferences_1 = require("./runway-preferences");
Object.defineProperty(exports, "RUNWAY_PREFERENCES_FILENAME", { enumerable: true, get: function () { return runway_preferences_1.RUNWAY_PREFERENCES_FILENAME; } });
const reference_data_1 = require("./reference-data");
const logger_1 = require("./logger");
exports.SERVER_DATASET_FILENAME = "server-dataset.json";
const sha256Hex = (value) => crypto_1.default.createHash("sha256").update(value).digest("hex");
// SHA-256 of the packaged atc-data.json exactly as it sits on disk, the bytes a client loads.
function packagedAtcDataSha256(packageEnvironmentPath) {
    return sha256Hex(fs_1.default.readFileSync(path_1.default.join(packageEnvironmentPath, atc_data_parser_1.PACKAGED_ATC_DATA_PATH)));
}
// The reason a data/ file beside the package is refused, or undefined when there is none or each is read; nothing is written.
function refusedReferenceData(packageEnvironmentPath) {
    try {
        (0, reference_data_1.readReferenceData)(packageEnvironmentPath);
        return undefined;
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
// The reason a pathRules file beside the package is refused, or undefined when there is none or it is read; nothing is written.
function refusedPathRules(packageEnvironmentPath) {
    if (!fs_1.default.existsSync(path_1.default.join(packageEnvironmentPath, path_rules_1.PATH_RULES_FILENAME)))
        return undefined;
    try {
        const manifest = JSON.parse(fs_1.default.readFileSync(path_1.default.join(packageEnvironmentPath, "package", "manifest.json"), "utf-8"));
        (0, path_rules_1.readPathRules)(packageEnvironmentPath, manifest.namespace);
        return undefined;
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
// The reason a runwayPreferences file beside the package is refused, or undefined when there is none or it is read; nothing is written.
function refusedRunwayPreferences(packageEnvironmentPath) {
    if (!fs_1.default.existsSync(path_1.default.join(packageEnvironmentPath, runway_preferences_1.RUNWAY_PREFERENCES_FILENAME)))
        return undefined;
    try {
        const manifest = JSON.parse(fs_1.default.readFileSync(path_1.default.join(packageEnvironmentPath, "package", "manifest.json"), "utf-8"));
        (0, runway_preferences_1.readRunwayPreferences)(packageEnvironmentPath, manifest.namespace);
        return undefined;
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
function emitServerDataset(packageEnvironmentPath, atcData, nse, areaSources = {}) {
    const manifestPath = path_1.default.join(packageEnvironmentPath, "package", "manifest.json");
    const manifest = JSON.parse(fs_1.default.readFileSync(manifestPath, "utf-8"));
    const pathRulesJson = (0, path_rules_1.readPathRules)(packageEnvironmentPath, manifest.namespace);
    const runwayPreferencesJson = (0, runway_preferences_1.readRunwayPreferences)(packageEnvironmentPath, manifest.namespace);
    const referenceData = (0, reference_data_1.readReferenceData)(packageEnvironmentPath);
    const atcDataJson = JSON.stringify(atcData);
    const nseJson = JSON.stringify(nse);
    const atcDataSha256 = sha256Hex(atcDataJson);
    const packagedSha256 = packagedAtcDataSha256(packageEnvironmentPath);
    if (packagedSha256 !== atcDataSha256) {
        throw new Error(`atcDataSha256 ${atcDataSha256} does not match the packaged ${atc_data_parser_1.PACKAGED_ATC_DATA_PATH} (${packagedSha256}); ` +
            `${exports.SERVER_DATASET_FILENAME} was not written`);
    }
    const envelope = {
        format: "neoradar-server-dataset",
        formatVersion: 1,
        namespace: manifest.namespace,
        packageVersion: manifest.version,
        generator: `neoradar-cli/${version_json_1.default.version}`,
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
    const outputPath = path_1.default.join(packageEnvironmentPath, exports.SERVER_DATASET_FILENAME);
    fs_1.default.writeFileSync(outputPath, artifact, "utf-8");
    for (const warning of referenceData.warnings)
        (0, logger_1.logReferenceDataWarning)(warning.file, warning.message);
    return outputPath;
}
// The convert's dataset step: a failed write fails the run (exit code 1) and returns false.
function runServerDatasetStep(packageEnvironmentPath, atcData, nse, spinner, areaSources = {}) {
    try {
        const artifactPath = emitServerDataset(packageEnvironmentPath, atcData, nse, areaSources);
        spinner.succeed(`Server dataset artifact written to ${artifactPath}`);
        return true;
    }
    catch (error) {
        spinner.fail(`Failed to write server dataset artifact, conversion failed: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        return false;
    }
}
//# sourceMappingURL=server-dataset.js.map