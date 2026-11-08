"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RUNWAY_PREFERENCES_SCHEMA = exports.RUNWAY_PREFERENCES_FILENAME = void 0;
exports.readRunwayPreferences = readRunwayPreferences;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ajv_1 = __importDefault(require("ajv"));
const runway_preferences_schema_json_1 = __importDefault(require("../definitions/runway-preferences.schema.json"));
exports.RUNWAY_PREFERENCES_FILENAME = "runwayPreferences.json";
exports.RUNWAY_PREFERENCES_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/runway-preferences.schema.json";
const validate = new ajv_1.default({ allErrors: true, strict: false }).compile(runway_preferences_schema_json_1.default);
// The mode's if/then and the runway set's anyOf branches restate the reason their own error gives.
const restatesAnother = (error) => error.keyword === "if" || error.schemaPath.includes("/anyOf/");
function reasonOf(error) {
    const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
    if (error.keyword === "additionalProperties") {
        const key = String(error.params.additionalProperty);
        return `${where ? `${where}/` : ""}${key}: ${where.endsWith("/when") ? "not a condition" : "not a key that may be set here"}`;
    }
    if (error.keyword === "false schema")
        return `${where}: not allowed with this configuration's mode`;
    if (error.keyword === "anyOf")
        return `${where}: names no runway`;
    return `${where || "document"}: ${error.message}`;
}
// The vAcc's runwayPreferences document as the server reads it, or undefined when the package has none. A file
// that cannot be read, is not JSON, fails the schema or names another vAcc throws with the reason.
function readRunwayPreferences(packageEnvironmentPath, namespace) {
    const file = path_1.default.join(packageEnvironmentPath, exports.RUNWAY_PREFERENCES_FILENAME);
    if (!fs_1.default.existsSync(file))
        return undefined;
    let document;
    try {
        document = JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch (error) {
        throw new Error(`${exports.RUNWAY_PREFERENCES_FILENAME} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!validate(document)) {
        const reasons = (validate.errors ?? []).filter((error) => !restatesAnother(error)).map(reasonOf);
        throw new Error(`${exports.RUNWAY_PREFERENCES_FILENAME} is refused: ${reasons.join("; ")}`);
    }
    // The server refuses unknown top-level keys, and the schema reference is only for the author's editor.
    const { $schema: _editorHint, ...served } = document;
    if (served.vacc.toLowerCase() !== namespace.toLowerCase()) {
        throw new Error(`${exports.RUNWAY_PREFERENCES_FILENAME} is refused: vacc: "${served.vacc}" is not "${namespace}", the package manifest namespace`);
    }
    return JSON.stringify(served);
}
//# sourceMappingURL=runway-preferences.js.map