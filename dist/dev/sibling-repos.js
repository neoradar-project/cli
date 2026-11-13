"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CLI_ROOT = void 0;
exports.resolveRepo = resolveRepo;
exports.siblingFile = siblingFile;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
// The CLI root is the nearest folder above this file, source or compiled, that holds neoradar.repos.json.
function findCliRoot() {
    for (let dir = __dirname;; dir = node_path_1.default.dirname(dir)) {
        if (node_fs_1.default.existsSync(node_path_1.default.join(dir, "neoradar.repos.json")))
            return dir;
        if (node_path_1.default.dirname(dir) === dir)
            throw new Error(`neoradar.repos.json not found above ${__dirname}`);
    }
}
exports.CLI_ROOT = findCliRoot();
const repoSubpaths = (id) => {
    const repos = JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(exports.CLI_ROOT, "neoradar.repos.json"), "utf-8")).repos;
    return [...repos[`@${id}`].defaultSubpaths, id];
};
// NEORADAR_<ID>_DIR, then an upward scan on defaultSubpaths; "" when unresolved (absent in CI), never a guess.
function resolveRepo(id) {
    const fromEnv = process.env[`NEORADAR_${id.toUpperCase()}_DIR`];
    if (fromEnv && node_fs_1.default.existsSync(fromEnv))
        return fromEnv;
    for (let dir = node_path_1.default.dirname(exports.CLI_ROOT);; dir = node_path_1.default.dirname(dir)) {
        const found = repoSubpaths(id).map((sub) => node_path_1.default.join(dir, sub)).find(node_fs_1.default.existsSync);
        if (found)
            return found;
        if (node_path_1.default.dirname(dir) === dir)
            return "";
    }
}
function siblingFile(id, ...parts) {
    const root = resolveRepo(id);
    const file = root && node_path_1.default.join(root, ...parts);
    return file && node_fs_1.default.existsSync(file) ? file : "";
}
//# sourceMappingURL=sibling-repos.js.map