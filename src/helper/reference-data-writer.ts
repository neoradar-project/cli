import fs from "fs";
import path from "path";
import { REFERENCE_DATA_FOLDER } from "./reference-data";

// JSON for a file an author edits by hand: two-space indents, and an array of plain values (a
// position, a list of airfields) kept on one line.
export function formatReferenceJson(value: unknown, indent = ""): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (value.every((item) => item === null || typeof item !== "object")) return `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
    return `[\n${value.map((item) => `${inner}${formatReferenceJson(item, inner)}`).join(",\n")}\n${indent}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    if (entries.length === 0) return "{}";
    return `{\n${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${formatReferenceJson(item, inner)}`).join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

// The data/ files an importer means to write that are already there. An importer writes once: the
// vAcc's copy is the master after that, so it is replaced only when the author says so.
export function existingReferenceFiles(packageEnvironmentPath: string, names: readonly string[]): string[] {
  return names.filter((name) => fs.existsSync(path.join(packageEnvironmentPath, REFERENCE_DATA_FOLDER, name)));
}

export function writeReferenceFile(packageEnvironmentPath: string, name: string, document: unknown): string {
  const folder = path.join(packageEnvironmentPath, REFERENCE_DATA_FOLDER);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, name);
  fs.writeFileSync(file, `${formatReferenceJson(document)}\n`, "utf-8");
  return file;
}
