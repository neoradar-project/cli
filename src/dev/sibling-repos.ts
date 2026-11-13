import fs from "node:fs";
import path from "node:path";

// The CLI root is the nearest folder above this file, source or compiled, that holds neoradar.repos.json.
function findCliRoot(): string {
  for (let dir = __dirname; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, "neoradar.repos.json"))) return dir;
    if (path.dirname(dir) === dir) throw new Error(`neoradar.repos.json not found above ${__dirname}`);
  }
}

export const CLI_ROOT: string = findCliRoot();

const repoSubpaths = (id: string): string[] => {
  const repos = JSON.parse(fs.readFileSync(path.join(CLI_ROOT, "neoradar.repos.json"), "utf-8")).repos as Record<string, { defaultSubpaths: string[] }>;
  return [...repos[`@${id}`].defaultSubpaths, id];
};

// NEORADAR_<ID>_DIR, then an upward scan on defaultSubpaths; "" when unresolved (absent in CI), never a guess.
export function resolveRepo(id: string): string {
  const fromEnv = process.env[`NEORADAR_${id.toUpperCase()}_DIR`];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (let dir = path.dirname(CLI_ROOT); ; dir = path.dirname(dir)) {
    const found = repoSubpaths(id).map((sub) => path.join(dir, sub)).find(fs.existsSync);
    if (found) return found;
    if (path.dirname(dir) === dir) return "";
  }
}

export function siblingFile(id: string, ...parts: string[]): string {
  const root = resolveRepo(id);
  const file = root && path.join(root, ...parts);
  return file && fs.existsSync(file) ? file : "";
}
