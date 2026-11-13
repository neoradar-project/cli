import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { defaultAtlasOutput, generateAtlas } from "../src/commands/atlas-generator";
import { convertAtlasFolder } from "../src/commands/convert";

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
