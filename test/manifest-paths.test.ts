import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { processFile, toManifestPath } from "../src/helper/publish/checksum";
import { LICENSED_ARTIFACT_EXCLUDE_PATTERNS, processAllFiles } from "../src/helper/publish/file-scanner";

test("toManifestPath_WindowsSeparators_BecomeForwardSlashes", () => {
  assert.equal(toManifestPath("profiles\\LON\\LON_S.stp"), "profiles/LON/LON_S.stp");
  assert.equal(toManifestPath("datasets\\maps/rmas.geojson"), "datasets/maps/rmas.geojson");
  assert.equal(toManifestPath("manifest.json"), "manifest.json");
});

test("processFile_WindowsStyleRelativePath_WritesTheManifestPathWithForwardSlashes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-manifest-paths-"));
  try {
    fs.mkdirSync(path.join(dir, "profiles", "LON"), { recursive: true });
    fs.writeFileSync(path.join(dir, "profiles", "LON", "LON_S.stp"), "{}");

    const relative = process.platform === "win32" ? "profiles\\LON\\LON_S.stp" : "profiles/LON/LON_S.stp";
    const file = await processFile(dir, relative);

    assert.equal(file.path, "profiles/LON/LON_S.stp");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("processAllFiles_NestedFolders_ListEveryPathWithForwardSlashesAndNoBackslash", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-manifest-paths-"));
  try {
    fs.mkdirSync(path.join(dir, "datasets", "maps"), { recursive: true });
    fs.mkdirSync(path.join(dir, "profiles", "LON"), { recursive: true });
    fs.writeFileSync(path.join(dir, "datasets", "maps", "rmas.geojson"), "{}");
    fs.writeFileSync(path.join(dir, "profiles", "LON", "LON_S.stp"), "{}");
    fs.writeFileSync(path.join(dir, "datasets", "airways.db"), "licensed");

    const paths = (await processAllFiles(dir, LICENSED_ARTIFACT_EXCLUDE_PATTERNS, true)).map((file) => file.path).sort();

    assert.deepEqual(paths, ["datasets/maps/rmas.geojson", "profiles/LON/LON_S.stp"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
