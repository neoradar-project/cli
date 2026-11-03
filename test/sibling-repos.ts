import fs from "node:fs";
import path from "node:path";

// A sibling repo is found as every repo finds one: NEORADAR_<ID>_DIR, then an upward scan from this checkout
// trying neoradar.repos.json's defaultSubpaths. Absent in CI, where the tests that need one skip.
const cliRoot = path.resolve(__dirname, "..", "..");

const repoSubpaths = (id: string): string[] => {
  const repos = JSON.parse(fs.readFileSync(path.join(cliRoot, "neoradar.repos.json"), "utf-8")).repos as Record<string, { defaultSubpaths: string[] }>;
  return [...repos[`@${id}`].defaultSubpaths, id];
};

export function resolveRepo(id: string): string {
  const fromEnv = process.env[`NEORADAR_${id.toUpperCase()}_DIR`];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (let dir = path.dirname(cliRoot); ; dir = path.dirname(dir)) {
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

export const CLI_ROOT = cliRoot;
