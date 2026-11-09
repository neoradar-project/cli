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
const validate = new ajv_1.default({ allErrors: true, strict: false, verbose: true }).compile(runway_preferences_schema_json_1.default);
const defs = runway_preferences_schema_json_1.default.$defs;
const conditionBranches = [defs.leaf, defs.conditionName, defs.combination];
const [operatorSchema, operandsSchema] = defs.combination.items;
const pathOf = (error) => error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
// The mode's if/then and the anyOf branches restate the reason their own error gives; under a condition, so do
// the branches whose type the value is not.
const restatesAnother = (error) => error.keyword === "if" ||
    error.schemaPath.includes("/anyOf/") ||
    (error.keyword === "type" && conditionBranches.includes(error.parentSchema));
// A condition's oneOf restates a branch's error, unless no branch gave one at or under that value.
const explainedBelow = (error, kept) => error.keyword === "oneOf" &&
    kept.some((other) => other.instancePath.startsWith(`${error.instancePath}/`) || (other.instancePath === error.instancePath && other.keyword !== "oneOf"));
function reasonOf(error) {
    const where = pathOf(error);
    const at = where || "document";
    const schema = error.parentSchema;
    switch (error.keyword) {
        case "additionalProperties": {
            const key = String(error.params.additionalProperty);
            return `${where ? `${where}/` : ""}${key}: ${schema === defs.leaf ? "not a condition" : "not a key that may be set here"}`;
        }
        case "false schema":
            return `${where}: not allowed with this configuration's mode`;
        case "anyOf":
            return schema === defs.airport ? `${where}: names neither configurations nor exclude` : `${where}: names no runway`;
        case "oneOf":
            return `${where}: not a condition: an object of conditions, a "$name" or [operator, [conditions]]`;
        case "enum":
            if (schema === operatorSchema)
                return `${where}: ${JSON.stringify(error.data)} is not AND, OR or NOT`;
            break;
        case "pattern":
            if (schema === defs.conditionName)
                return `${where}: ${JSON.stringify(error.data)} is not a $name: a $, a lower-case letter, then up to 23 letters or digits`;
            break;
        case "minProperties":
            if (schema === defs.leaf)
                return `${where}: names no condition`;
            break;
        case "minItems":
            if (schema === operandsSchema)
                return `${where}: lists no condition`;
            break;
        case "type":
            if (schema === operandsSchema)
                return `${where}: not a list: an operator takes [operator, [conditions]]`;
            break;
    }
    return `${at}: ${error.message}`;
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
        const kept = (validate.errors ?? []).filter((error) => !restatesAnother(error));
        const reasons = kept.filter((error) => !explainedBelow(error, kept)).map(reasonOf);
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