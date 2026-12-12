"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.serialiseCatalog = exports.DEFINITIONS_DIR = exports.CATALOG_FILE = exports.VENDORED_SCHEMAS = void 0;
exports.readClientAircraftRows = readClientAircraftRows;
exports.syncCatalog = syncCatalog;
exports.syncVendored = syncVendored;
exports.main = main;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const sibling_repos_1 = require("./sibling-repos");
// The copies the CLI vendors, each held equal with its original by a test that skips when the sibling is absent.
// Vendored schema name, then its path inside @schemas.
exports.VENDORED_SCHEMAS = [
    ["altimetry.schema.json", node_path_1.default.join("data", "altimetry.schema.json")],
    ["cas.schema.json", node_path_1.default.join("data", "cas.schema.json")],
    ["holds.schema.json", node_path_1.default.join("data", "holds.schema.json")],
    ["path-rules.schema.json", node_path_1.default.join("datasets", "path-rules.schema.json")],
    ["runway-preferences.schema.json", node_path_1.default.join("datasets", "runway-preferences.schema.json")],
    ["labels.schema.json", node_path_1.default.join("systems", "labels.schema.json")],
];
exports.CATALOG_FILE = node_path_1.default.join(sibling_repos_1.CLI_ROOT, "src", "definitions", "es-tags", "neoradar-catalog.json");
exports.DEFINITIONS_DIR = node_path_1.default.join(sibling_repos_1.CLI_ROOT, "src", "definitions");
const STRING = String.raw `"(?:[^"\\]|\\.)*"`;
const ROW = new RegExp(String.raw `new\(\s*(${STRING}|[A-Za-z_][A-Za-z0-9_]*)\s*,\s*(${STRING})\s*,\s*(${STRING}|[A-Za-z_][A-Za-z0-9_.]*)\s*,\s*DataType\.Aircraft\s*,\s*ExpressionCatalog\.([A-Za-z0-9_]+)\s*,\s*ExpressionValueType\.([A-Za-z0-9_]+)`, "g");
const CONSTANT = new RegExp(String.raw `const\s+string\s+([A-Za-z0-9_]+)\s*=\s*((?:${STRING}\s*\+?\s*)+);`, "g");
const GROUP = /const\s+string\s+(Group[A-Za-z0-9_]+)\s*=\s*"([^"]*)"\s*;/g;
const ESCAPES = { '"': '"', "\\": "\\", "'": "'", n: "\n", t: "\t", r: "\r", "0": "\0" };
function unquote(literal, where) {
    const body = literal.slice(1, -1);
    return body.replace(/\\(.)/gs, (_, escaped) => {
        if (!(escaped in ESCAPES))
            throw new Error(`${where}: the C# escape \\${escaped} in ${literal.slice(0, 40)} is not one the sync reads`);
        return ESCAPES[escaped];
    });
}
const concatenated = (parts, where) => [...parts.matchAll(new RegExp(STRING, "g"))].map((part) => unquote(part[0], where)).join("");
function listFiles(dir, found = []) {
    for (const entry of node_fs_1.default.readdirSync(dir, { withFileTypes: true })) {
        const full = node_path_1.default.join(dir, entry.name);
        if (entry.isDirectory())
            listFiles(full, found);
        else if (entry.name.endsWith("Expressions.cs") || entry.name === "ExpressionCatalog.cs")
            found.push(full);
    }
    return found;
}
// Every ExpressionVariableInfo row whose context is DataType.Aircraft under the client's NeoRadar.Core, in file order.
function readClientAircraftRows(coreDir) {
    const files = listFiles(coreDir).sort();
    const groups = new Map();
    for (const file of files)
        for (const match of node_fs_1.default.readFileSync(file, "utf-8").matchAll(GROUP))
            groups.set(match[1], match[2]);
    const rows = [];
    for (const file of files) {
        const text = node_fs_1.default.readFileSync(file, "utf-8");
        const constants = new Map();
        for (const match of text.matchAll(CONSTANT))
            constants.set(match[1], concatenated(match[2], file));
        const expected = [...text.matchAll(/DataType\.Aircraft\s*,\s*ExpressionCatalog\./g)].length;
        let read = 0;
        for (const match of text.matchAll(ROW)) {
            read++;
            const where = `${file}: ${match[1]}`;
            const group = groups.get(match[4]);
            if (group === undefined)
                throw new Error(`${where}: ExpressionCatalog.${match[4]} is not a Group constant the sync found`);
            const described = match[3].startsWith('"') ? unquote(match[3], where) : constants.get(match[3]);
            if (described === undefined)
                throw new Error(`${where}: the description ${match[3]} is neither a string nor a const string in the same file`);
            const key = match[1].startsWith('"') ? unquote(match[1], where) : constants.get(match[1]);
            if (key === undefined)
                throw new Error(`${where}: the key ${match[1]} is neither a string nor a const string in the same file`);
            rows.push({ key, title: unquote(match[2], where), description: described, group, valueType: match[5] });
        }
        if (read !== expected)
            throw new Error(`${file}: ${expected} aircraft rows by shape but the sync read ${read}; a row has a form it does not know`);
    }
    const seen = new Set();
    for (const row of rows) {
        if (seen.has(row.key))
            throw new Error(`the key ${row.key} is declared twice in ${coreDir}`);
        seen.add(row.key);
    }
    return rows;
}
// Keeps the existing order, drops the keys the client no longer declares and puts a new key after the last entry of its group.
function syncCatalog(existing, rows, commit) {
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const items = [];
    const changed = [];
    const removed = [];
    for (const entry of existing.items) {
        const row = byKey.get(entry.key);
        if (!row)
            removed.push(entry.key);
        else {
            if (JSON.stringify(entry) !== JSON.stringify(row))
                changed.push(entry.key);
            items.push(row);
        }
    }
    const present = new Set(items.map((entry) => entry.key));
    const added = [];
    for (const row of rows) {
        if (present.has(row.key))
            continue;
        let at = -1;
        items.forEach((entry, index) => {
            if (entry.group === row.group)
                at = index;
        });
        if (at < 0)
            items.push(row);
        else
            items.splice(at + 1, 0, row);
        added.push(row.key);
    }
    return { catalog: { source: { ...existing.source, commit }, items }, added, removed, changed };
}
const serialiseCatalog = (catalog) => `${JSON.stringify(catalog, null, 1)}\n`;
exports.serialiseCatalog = serialiseCatalog;
function clientCommit(clientRoot) {
    const git = (...args) => (0, node_child_process_1.execFileSync)("git", ["-C", clientRoot, ...args], { encoding: "utf-8" }).trim();
    try {
        return `${git("rev-parse", "--abbrev-ref", "HEAD")} ${git("rev-parse", "--short=8", "HEAD")}`;
    }
    catch (error) {
        console.warn(`sync-vendored: could not read @client's commit (${error instanceof Error ? error.message : String(error)}); the catalogue's source.commit says unknown`);
        return "unknown";
    }
}
// With check set nothing is written; the report says what a write would change.
function syncVendored(clientRoot, schemasRoot, check) {
    const existing = JSON.parse(node_fs_1.default.readFileSync(exports.CATALOG_FILE, "utf-8"));
    const rows = readClientAircraftRows(node_path_1.default.join(clientRoot, "src", "NeoRadar.Core"));
    const catalog = syncCatalog(existing, rows, clientCommit(clientRoot));
    const sameCommit = catalog.catalog.source.commit === existing.source.commit;
    const differs = catalog.added.length + catalog.removed.length + catalog.changed.length > 0;
    if (!check && (differs || !sameCommit))
        node_fs_1.default.writeFileSync(exports.CATALOG_FILE, (0, exports.serialiseCatalog)(catalog.catalog));
    const schemasChanged = [];
    for (const [vendored, original] of exports.VENDORED_SCHEMAS) {
        const from = node_path_1.default.join(schemasRoot, original);
        if (!node_fs_1.default.existsSync(from))
            throw new Error(`${from} does not exist: @schemas moved or renamed ${original}`);
        const to = node_path_1.default.join(exports.DEFINITIONS_DIR, vendored);
        if (node_fs_1.default.readFileSync(from).equals(node_fs_1.default.readFileSync(to)))
            continue;
        schemasChanged.push(vendored);
        if (!check)
            node_fs_1.default.copyFileSync(from, to);
    }
    return { catalog, schemasChanged };
}
function main(args) {
    const check = args.includes("--check");
    const clientRoot = (0, sibling_repos_1.resolveRepo)("client");
    const schemasRoot = (0, sibling_repos_1.resolveRepo)("schemas");
    if (!clientRoot || !schemasRoot) {
        console.error(`sync-vendored: ${[!clientRoot && "@client", !schemasRoot && "@schemas"].filter(Boolean).join(" and ")} did not resolve; set NEORADAR_CLIENT_DIR or NEORADAR_SCHEMAS_DIR`);
        return 2;
    }
    const { catalog, schemasChanged } = syncVendored(clientRoot, schemasRoot, check);
    const lines = [
        `catalogue: ${catalog.catalog.items.length} keys; added ${catalog.added.join(", ") || "none"}; removed ${catalog.removed.join(", ") || "none"}; text changed ${catalog.changed.join(", ") || "none"}`,
        `schemas: ${schemasChanged.length > 0 ? schemasChanged.join(", ") : "all equal"}`,
    ];
    console.log(lines.join("\n"));
    const differs = catalog.added.length + catalog.removed.length + catalog.changed.length + schemasChanged.length > 0;
    if (check && differs) {
        console.error("sync-vendored: the vendored copies differ from @client and @schemas; run pnpm sync-vendored");
        return 1;
    }
    return 0;
}
if (require.main === module)
    process.exitCode = main(process.argv.slice(2));
//# sourceMappingURL=sync-vendored.js.map