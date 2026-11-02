"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DECISIONS_FORMAT_VERSION = exports.DECISIONS_FORMAT = void 0;
exports.readDecisions = readDecisions;
exports.writeDecisions = writeDecisions;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
exports.DECISIONS_FORMAT = "neoradar-es-tags-decisions";
exports.DECISIONS_FORMAT_VERSION = 1;
// One file serves every family of a vAcc: a key is a plugin's item or function id (or a level, type or
// option), so the same item is answered once wherever it sits. No file is no decisions.
function readDecisions(file) {
    if (!fs_1.default.existsSync(file))
        return {};
    let document;
    try {
        document = JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch (error) {
        throw new Error(`${file} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const envelope = document;
    if (envelope.format !== exports.DECISIONS_FORMAT || envelope.formatVersion !== exports.DECISIONS_FORMAT_VERSION) {
        throw new Error(`${file} is not a ${exports.DECISIONS_FORMAT} file of version ${exports.DECISIONS_FORMAT_VERSION}`);
    }
    if (envelope.decisions === null || typeof envelope.decisions !== "object" || Array.isArray(envelope.decisions)) {
        throw new Error(`${file}: decisions is not an object`);
    }
    const decisions = {};
    for (const [key, value] of Object.entries(envelope.decisions)) {
        decisions[key] = checkedDecision(file, key, value);
    }
    return decisions;
}
function checkedDecision(file, key, value) {
    const decision = value;
    if (typeof decision?.name !== "string")
        throw new Error(`${file}: ${key} has no name`);
    const answer = decision.answer;
    const forms = [
        ["use", (v) => Array.isArray(v) && v.length > 0 && v.every((item) => typeof item?.itemName === "string")],
        ["text", (v) => typeof v === "string"],
        ["action", (v) => typeof v === "string"],
        ["choice", (v) => typeof v === "string"],
        ["leaveOut", (v) => v === true],
    ];
    const keys = answer && typeof answer === "object" ? Object.keys(answer) : [];
    const form = forms.find(([name]) => keys.length === 1 && keys[0] === name);
    if (!form || !form[1](answer[form[0]])) {
        throw new Error(`${file}: ${key} has no answer of the form use, text, action, choice or leaveOut`);
    }
    return { name: decision.name, answer: answer };
}
function writeDecisions(file, decisions) {
    const sorted = {};
    for (const key of Object.keys(decisions).sort())
        sorted[key] = decisions[key];
    const document = { format: exports.DECISIONS_FORMAT, formatVersion: exports.DECISIONS_FORMAT_VERSION, decisions: sorted };
    fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(file)), { recursive: true });
    fs_1.default.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`);
}
//# sourceMappingURL=decisions.js.map