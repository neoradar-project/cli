import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { distributeCommand } from "../src/commands/distribute";
import { splitFontFiles } from "../src/helper/package-fonts";

test("distribute_FontsTheClientCannotLoad_AreNotListedAndUpperCaseExtensionsAre", async () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-distribute-fonts-"));
  const previousExitCode = process.exitCode;
  try {
    const packageDir = path.join(envDir, "package");
    fs.mkdirSync(path.join(packageDir, "fonts"), { recursive: true });
    for (const name of ["a.ttf", "b.OTF", "c.ttc", "d.fnt", "e.sdf", "f.woff"]) {
      fs.writeFileSync(path.join(packageDir, "fonts", name), "x");
    }
    fs.writeFileSync(path.join(packageDir, "manifest.json"), JSON.stringify({ name: "Test", id: "TEST_1", version: "1.0.0", namespace: "ns", mapLayers: [] }));
    process.exitCode = undefined;

    await distributeCommand(envDir, undefined, undefined, true);

    const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, "manifest.json"), "utf-8"));
    const sources = manifest.fonts.map((f: { src: string }) => f.src).sort();
    assert.deepEqual(sources, ["a.ttf", "b.OTF", "c.ttc"]);
    assert.deepEqual(manifest.fonts.map((f: { alias: string }) => f.alias).sort(), ["a", "b", "c"]);
  } finally {
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

const runDistributeCapturingWarnings = async (fontFiles: string[], manifestFonts: { alias: string; src: string }[]): Promise<string> => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-distribute-fonts-warn-"));
  const previousExitCode = process.exitCode;
  const originalWrite = process.stderr.write.bind(process.stderr);
  let captured = "";
  try {
    const packageDir = path.join(envDir, "package");
    fs.mkdirSync(path.join(packageDir, "fonts"), { recursive: true });
    for (const name of fontFiles) fs.writeFileSync(path.join(packageDir, "fonts", name), "x");
    fs.writeFileSync(
      path.join(packageDir, "manifest.json"),
      JSON.stringify({ name: "Test", id: "TEST_1", version: "1.0.0", namespace: "ns", mapLayers: [], fonts: manifestFonts })
    );
    process.stderr.write = ((chunk: unknown): boolean => {
      captured += String(chunk);
      return true;
    }) as typeof process.stderr.write;
    await distributeCommand(envDir, undefined, undefined, true);
    return captured;
  } finally {
    process.stderr.write = originalWrite;
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
};

test("distribute_AFontFileTheClientCannotLoad_IsWarnedAboutByName", async () => {
  const output = await runDistributeCapturingWarnings(["a.ttf", "d.fnt", "e.sdf"], []);

  assert.match(output, /d\.fnt, e\.sdf/);
  assert.doesNotMatch(output, /a\.ttf,|, a\.ttf/);
});

test("distribute_AManifestFontEntryTheClientCannotLoad_IsWarnedAboutByAlias", async () => {
  const output = await runDistributeCapturingWarnings(["a.ttf"], [{ alias: "old", src: "old.fnt" }, { alias: "a", src: "a.ttf" }]);

  assert.match(output, /old \(old\.fnt\)/);
  assert.doesNotMatch(output, /a \(a\.ttf\)/);
});

test("splitFontFiles_OtherFiles_AreReturnedAsIgnoredForTheWarning", () => {
  const split = splitFontFiles(["a.ttf", "B.TTC", "d.fnt", "e.sdf", "readme.txt"]);
  assert.deepEqual(split.loadable, ["a.ttf", "B.TTC"]);
  assert.deepEqual(split.ignored, ["d.fnt", "e.sdf", "readme.txt"]);
});
