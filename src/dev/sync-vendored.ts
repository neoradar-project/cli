import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { CLI_ROOT, resolveRepo } from "./sibling-repos";

// The copies the CLI vendors, each held equal with its original by a test that skips when the sibling is absent.
// Vendored schema name, then its path inside @schemas.
export const VENDORED_SCHEMAS: [string, string][] = [
  ["altimetry.schema.json", path.join("data", "altimetry.schema.json")],
  ["cas.schema.json", path.join("data", "cas.schema.json")],
  ["holds.schema.json", path.join("data", "holds.schema.json")],
  ["path-rules.schema.json", path.join("datasets", "path-rules.schema.json")],
  ["runway-preferences.schema.json", path.join("datasets", "runway-preferences.schema.json")],
  ["labels.schema.json", path.join("systems", "labels.schema.json")],
];

export const CATALOG_FILE = path.join(CLI_ROOT, "src", "definitions", "es-tags", "neoradar-catalog.json");
export const DEFINITIONS_DIR = path.join(CLI_ROOT, "src", "definitions");

export interface CatalogEntry {
  key: string;
  title: string;
  description: string;
  group: string;
  valueType: string;
}

export interface CatalogFile {
  source: { repo: string; commit: string; files: string; note: string };
  items: CatalogEntry[];
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const ROW = new RegExp(
  String.raw`new\(\s*(${STRING}|[A-Za-z_][A-Za-z0-9_]*)\s*,\s*(${STRING})\s*,\s*(${STRING}|[A-Za-z_][A-Za-z0-9_.]*)\s*,\s*DataType\.Aircraft\s*,\s*ExpressionCatalog\.([A-Za-z0-9_]+)\s*,\s*ExpressionValueType\.([A-Za-z0-9_]+)`,
  "g"
);
const CONSTANT = new RegExp(String.raw`const\s+string\s+([A-Za-z0-9_]+)\s*=\s*((?:${STRING}\s*\+?\s*)+);`, "g");
const GROUP = /const\s+string\s+(Group[A-Za-z0-9_]+)\s*=\s*"([^"]*)"\s*;/g;

const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", "'": "'", n: "\n", t: "\t", r: "\r", "0": "\0" };

function unquote(literal: string, where: string): string {
  const body = literal.slice(1, -1);
  return body.replace(/\\(.)/gs, (_, escaped: string) => {
    if (!(escaped in ESCAPES)) throw new Error(`${where}: the C# escape \\${escaped} in ${literal.slice(0, 40)} is not one the sync reads`);
    return ESCAPES[escaped];
  });
}

const concatenated = (parts: string, where: string): string => [...parts.matchAll(new RegExp(STRING, "g"))].map((part) => unquote(part[0], where)).join("");

function listFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, found);
    else if (entry.name.endsWith("Expressions.cs") || entry.name === "ExpressionCatalog.cs") found.push(full);
  }
  return found;
}

// Every ExpressionVariableInfo row whose context is DataType.Aircraft under the client's NeoRadar.Core, in file order.
export function readClientAircraftRows(coreDir: string): CatalogEntry[] {
  const files = listFiles(coreDir).sort();
  const groups = new Map<string, string>();
  for (const file of files) for (const match of fs.readFileSync(file, "utf-8").matchAll(GROUP)) groups.set(match[1], match[2]);

  const rows: CatalogEntry[] = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf-8");
    const constants = new Map<string, string>();
    for (const match of text.matchAll(CONSTANT)) constants.set(match[1], concatenated(match[2], file));
    const expected = [...text.matchAll(/DataType\.Aircraft\s*,\s*ExpressionCatalog\./g)].length;
    let read = 0;
    for (const match of text.matchAll(ROW)) {
      read++;
      const where = `${file}: ${match[1]}`;
      const group = groups.get(match[4]);
      if (group === undefined) throw new Error(`${where}: ExpressionCatalog.${match[4]} is not a Group constant the sync found`);
      const described = match[3].startsWith('"') ? unquote(match[3], where) : constants.get(match[3]);
      if (described === undefined) throw new Error(`${where}: the description ${match[3]} is neither a string nor a const string in the same file`);
      const key = match[1].startsWith('"') ? unquote(match[1], where) : constants.get(match[1]);
      if (key === undefined) throw new Error(`${where}: the key ${match[1]} is neither a string nor a const string in the same file`);
      rows.push({ key, title: unquote(match[2], where), description: described, group, valueType: match[5] });
    }
    if (read !== expected) throw new Error(`${file}: ${expected} aircraft rows by shape but the sync read ${read}; a row has a form it does not know`);
  }
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.key)) throw new Error(`the key ${row.key} is declared twice in ${coreDir}`);
    seen.add(row.key);
  }
  return rows;
}

export interface CatalogSync {
  catalog: CatalogFile;
  added: string[];
  removed: string[];
  changed: string[];
}

// Keeps the existing order, drops the keys the client no longer declares and puts a new key after the last entry of its group.
export function syncCatalog(existing: CatalogFile, rows: CatalogEntry[], commit: string): CatalogSync {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const items: CatalogEntry[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  for (const entry of existing.items) {
    const row = byKey.get(entry.key);
    if (!row) removed.push(entry.key);
    else {
      if (JSON.stringify(entry) !== JSON.stringify(row)) changed.push(entry.key);
      items.push(row);
    }
  }
  const present = new Set(items.map((entry) => entry.key));
  const added: string[] = [];
  for (const row of rows) {
    if (present.has(row.key)) continue;
    let at = -1;
    items.forEach((entry, index) => {
      if (entry.group === row.group) at = index;
    });
    if (at < 0) items.push(row);
    else items.splice(at + 1, 0, row);
    added.push(row.key);
  }
  return { catalog: { source: { ...existing.source, commit }, items }, added, removed, changed };
}

export const serialiseCatalog = (catalog: CatalogFile): string => `${JSON.stringify(catalog, null, 1)}\n`;

function clientCommit(clientRoot: string): string {
  const git = (...args: string[]): string => execFileSync("git", ["-C", clientRoot, ...args], { encoding: "utf-8" }).trim();
  try {
    return `${git("rev-parse", "--abbrev-ref", "HEAD")} ${git("rev-parse", "--short=8", "HEAD")}`;
  } catch (error) {
    console.warn(`sync-vendored: could not read @client's commit (${error instanceof Error ? error.message : String(error)}); the catalogue's source.commit says unknown`);
    return "unknown";
  }
}

export interface SyncReport {
  catalog: CatalogSync;
  schemasChanged: string[];
}

// With check set nothing is written; the report says what a write would change.
export function syncVendored(clientRoot: string, schemasRoot: string, check: boolean): SyncReport {
  const existing = JSON.parse(fs.readFileSync(CATALOG_FILE, "utf-8")) as CatalogFile;
  const rows = readClientAircraftRows(path.join(clientRoot, "src", "NeoRadar.Core"));
  const catalog = syncCatalog(existing, rows, clientCommit(clientRoot));
  const sameCommit = catalog.catalog.source.commit === existing.source.commit;
  const differs = catalog.added.length + catalog.removed.length + catalog.changed.length > 0;
  if (!check && (differs || !sameCommit)) fs.writeFileSync(CATALOG_FILE, serialiseCatalog(catalog.catalog));

  const schemasChanged: string[] = [];
  for (const [vendored, original] of VENDORED_SCHEMAS) {
    const from = path.join(schemasRoot, original);
    if (!fs.existsSync(from)) throw new Error(`${from} does not exist: @schemas moved or renamed ${original}`);
    const to = path.join(DEFINITIONS_DIR, vendored);
    if (fs.readFileSync(from).equals(fs.readFileSync(to))) continue;
    schemasChanged.push(vendored);
    if (!check) fs.copyFileSync(from, to);
  }
  return { catalog, schemasChanged };
}

export function main(args: string[]): number {
  const check = args.includes("--check");
  const clientRoot = resolveRepo("client");
  const schemasRoot = resolveRepo("schemas");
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

if (require.main === module) process.exitCode = main(process.argv.slice(2));
