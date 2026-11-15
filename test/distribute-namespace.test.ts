import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { distributeCommand } from "../src/commands/distribute";

test("distribute_UnsafeManifestNamespace_ExitsNonZeroBeforeTheIndexerRuns", async () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-distribute-"));
  const previousExitCode = process.exitCode;
  try {
    const packageDir = path.join(envDir, "package");
    fs.mkdirSync(path.join(packageDir, "datasets"), { recursive: true });
    fs.writeFileSync(path.join(packageDir, "datasets", "extra.geojson"), JSON.stringify({ type: "FeatureCollection", features: [] }));
    const manifestPath = path.join(packageDir, "manifest.json");
    const handWritten = JSON.stringify({ name: "Test", id: "TEST_1", version: "1.0.0", namespace: "a/b", mapLayers: [] });
    fs.writeFileSync(manifestPath, handWritten);
    process.exitCode = undefined;

    await distributeCommand(envDir, undefined, undefined, false);

    assert.equal(process.exitCode, 1);
    assert.equal(fs.readFileSync(manifestPath, "utf-8"), handWritten, "the indexer has not rewritten the manifest");
    assert.ok(!fs.existsSync(path.join(envDir, "dist")), "nothing is zipped");
  } finally {
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});
