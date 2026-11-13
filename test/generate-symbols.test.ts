import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { defaultAtlasOutput, generateAtlas } from "../src/commands/atlas-generator";
import { convertAtlasFolder } from "../src/commands/convert";
import { buildProgram } from "../src/program";

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

function symbolsEnvironment(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-symbols-"));
  fs.mkdirSync(path.join(root, "symbols", "airports"), { recursive: true });
  fs.writeFileSync(path.join(root, "symbols", "dot.png"), ONE_PIXEL_PNG);
  fs.writeFileSync(path.join(root, "symbols", "airports", "tower.png"), ONE_PIXEL_PNG);
  return root;
}

function frameNames(sheetPath: string): string[] {
  return Object.keys(JSON.parse(fs.readFileSync(sheetPath, "utf-8")).frames);
}

test("generate-symbols writes its default output outside the folder it read", async () => {
  const root = symbolsEnvironment();
  const symbols = path.join(root, "symbols");

  await generateAtlas(symbols);

  assert.deepEqual(fs.readdirSync(symbols).sort(), ["airports", "dot.png"]);
  assert.deepEqual(frameNames(path.join(root, "symbols-atlas", "symbols.json")).sort(), ["airports/tower", "dot"]);
});

test("convert after generate-symbols packs no frame nobody drew", async () => {
  const root = symbolsEnvironment();
  await generateAtlas(path.join(root, "symbols"));

  await convertAtlasFolder(root);

  const frames = frameNames(path.join(root, "package", "images", "symbols.json")).sort();
  assert.deepEqual(frames, ["airports/tower", "dot"]);
});

test("the default atlas output is beside the input folder, never inside it", () => {
  const input = path.resolve("some", "env", "symbols");

  const output = defaultAtlasOutput(input);

  assert.equal(output, path.resolve("some", "env", "symbols-atlas"));
  assert.ok(!output.startsWith(input + path.sep), "an output inside the input would be packed on the next run");
});

// A packer that never calls back must fail the test, not hang it.
function within<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("never settled")), 5000).unref())]);
}

test("a corrupt PNG fails generateAtlas and names the file", async () => {
  const root = symbolsEnvironment();
  fs.writeFileSync(path.join(root, "symbols", "bad.png"), "notpng");

  await assert.rejects(within(generateAtlas(path.join(root, "symbols"))), /bad\.png/);
});

test("a corrupt PNG fails convertAtlasFolder", async () => {
  const root = symbolsEnvironment();
  fs.writeFileSync(path.join(root, "symbols", "bad.png"), "notpng");

  await assert.rejects(within(convertAtlasFolder(root)), /bad\.png/);
});

test("a folder holding only a corrupt PNG fails rather than writing nothing", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-symbols-"));
  fs.mkdirSync(path.join(root, "symbols"));
  fs.writeFileSync(path.join(root, "symbols", "bad.png"), "notpng");

  await assert.rejects(within(generateAtlas(path.join(root, "symbols"))), /bad\.png/);
});

test("a missing or empty input folder fails generateAtlas", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-symbols-"));
  fs.mkdirSync(path.join(root, "empty"));

  await assert.rejects(within(generateAtlas(path.join(root, "missing"))), /does not exist/);
  await assert.rejects(within(generateAtlas(path.join(root, "empty"))), /No PNG files/);
});

test("generate-symbols on a missing folder exits non-zero", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-symbols-"));
  const before = process.exitCode;
  process.exitCode = undefined;

  try {
    await buildProgram().parseAsync(["node", "neoradar-cli", "generate-symbols", path.join(root, "missing")]);

    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = before;
  }
});
