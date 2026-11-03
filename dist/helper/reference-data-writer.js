"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatReferenceJson = formatReferenceJson;
exports.existingReferenceFiles = existingReferenceFiles;
exports.writeReferenceFile = writeReferenceFile;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const reference_data_1 = require("./reference-data");
// JSON for a file an author edits by hand: two-space indents, and an array of plain values (a
// position, a list of airfields) kept on one line.
function formatReferenceJson(value, indent = "") {
    const inner = `${indent}  `;
    if (Array.isArray(value)) {
        if (value.length === 0)
            return "[]";
        if (value.every((item) => item === null || typeof item !== "object"))
            return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
        return `[\n${value.map((item) => `${inner}${formatReferenceJson(item, inner)}`).join(",\n")}\n${indent}]`;
    }
    if (value !== null && typeof value === "object") {
        const entries = Object.entries(value).filter(([, item]) => item !== undefined);
        if (entries.length === 0)
            return "{}";
        return `{\n${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${formatReferenceJson(item, inner)}`).join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(value);
}
// The data/ files an importer means to write that are already there. An importer writes once: the
// vAcc's copy is the master after that, so it is replaced only when the author says so.
function existingReferenceFiles(packageEnvironmentPath, names) {
    return names.filter((name) => fs_1.default.existsSync(path_1.default.join(packageEnvironmentPath, reference_data_1.REFERENCE_DATA_FOLDER, name)));
}
function writeReferenceFile(packageEnvironmentPath, name, document) {
    const folder = path_1.default.join(packageEnvironmentPath, reference_data_1.REFERENCE_DATA_FOLDER);
    fs_1.default.mkdirSync(folder, { recursive: true });
    const file = path_1.default.join(folder, name);
    fs_1.default.writeFileSync(file, `${formatReferenceJson(document)}\n`, "utf-8");
    return file;
}
//# sourceMappingURL=reference-data-writer.js.map