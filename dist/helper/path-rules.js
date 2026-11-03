"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PATH_RULES_SCHEMA = exports.PATH_RULES_FILENAME = void 0;
exports.readPathRules = readPathRules;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ajv_1 = __importDefault(require("ajv"));
const path_rules_schema_json_1 = __importDefault(require("../definitions/path-rules.schema.json"));
exports.PATH_RULES_FILENAME = "pathRules.json";
exports.PATH_RULES_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/path-rules.schema.json";
const validate = new ajv_1.default({ allErrors: true, strict: false }).compile(path_rules_schema_json_1.default);
function reasonOf(error) {
    const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
    if (error.keyword === "additionalProperties") {
        const key = String(error.params.additionalProperty);
        return `${where ? `${where}/` : ""}${key}: not a key that may be set here`;
    }
    return `${where || "document"}: ${error.message}`;
}
// The vAcc's pathRules document as the server reads it, or undefined when the package has none. A file
// that cannot be read, is not JSON, fails the schema or names another vAcc throws with the reason.
function readPathRules(packageEnvironmentPath, namespace) {
    const file = path_1.default.join(packageEnvironmentPath, exports.PATH_RULES_FILENAME);
    if (!fs_1.default.existsSync(file))
        return undefined;
    let document;
    try {
        document = JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch (error) {
        throw new Error(`${exports.PATH_RULES_FILENAME} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!validate(document)) {
        throw new Error(`${exports.PATH_RULES_FILENAME} is refused: ${(validate.errors ?? []).map(reasonOf).join("; ")}`);
    }
    // The server refuses unknown top-level keys, and the schema reference is only for the author's editor.
    const { $schema: _editorHint, ...served } = document;
    if (served.vacc.toLowerCase() !== namespace.toLowerCase()) {
        throw new Error(`${exports.PATH_RULES_FILENAME} is refused: vacc: "${served.vacc}" is not "${namespace}", the package manifest namespace`);
    }
    return JSON.stringify(served);
}
//# sourceMappingURL=path-rules.js.map