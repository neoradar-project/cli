import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zip } from "zip-a-folder";

import { initPackage } from "../src/commands/init-package";
import { buildProgram } from "../src/program";

function scratch(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-init-"));
}

async function baseZip(parent: string): Promise<Uint8Array> {
  const source = path.join(parent, "zip-source");
  fs.mkdirSync(path.join(source, "base-package-abc", "systems"), { recursive: true });
  fs.writeFileSync(path.join(source, "base-package-abc", "manifest.json"), JSON.stringify({ name: "base", version: "1.0.0" }));
  fs.writeFileSync(path.join(source, "base-package-abc", "systems", "lists.json"), "{}");
  const archive = path.join(parent, "base.zip");
  await zip(source, archive);
  return fs.readFileSync(archive);
}

test("a failed download leaves no package folder and surfaces the error", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");

  await assert.rejects(
    initPackage(target, "My Package", undefined, async () => {
      throw new Error("offline");
    }),
    /offline/
  );

  assert.deepEqual(fs.readdirSync(parent), []);
});

test("init succeeds on the retry after a failed download", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");
  await assert.rejects(
    initPackage(target, "My Package", undefined, async () => {
      throw new Error("offline");
    })
  );
  const archive = await baseZip(scratch());

  await initPackage(target, "My Package", "mypkg", async () => ({ version: "1.0.0", zip: archive }));

  const manifest = JSON.parse(fs.readFileSync(path.join(target, "package", "manifest.json"), "utf-8"));
  assert.equal(manifest.namespace, "mypkg");
  assert.ok(fs.existsSync(path.join(target, "package", "systems", "lists.json")));
  for (const folder of ["sector_files", "euroscope_data", "icao_data", "ASRs"]) assert.ok(fs.existsSync(path.join(target, folder)), folder);
  assert.ok(fs.existsSync(path.join(target, "config.json")));
  assert.deepEqual(fs.readdirSync(parent), ["MyPackage"]);
});

// The client never read centerPoint; the manifest schema no longer offers it, so a package made now must not carry one.
test("init writes no centerPoint", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");
  const archive = await baseZip(scratch());

  await initPackage(target, "My Package", undefined, async () => ({ version: "1.0.0", zip: archive }));

  const manifest = JSON.parse(fs.readFileSync(path.join(target, "package", "manifest.json"), "utf-8"));
  assert.equal("centerPoint" in manifest, false);
});

test("init writes no basePackageVersion, which nothing reads", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");
  const archive = await baseZip(scratch());

  await initPackage(target, "My Package", undefined, async () => ({ version: "1.0.0", zip: archive }));

  const manifest = JSON.parse(fs.readFileSync(path.join(target, "package", "manifest.json"), "utf-8"));
  assert.equal("basePackageVersion" in manifest, false);
});

const failingDownload = async (): Promise<never> => {
  throw new Error("offline");
};

async function zipWithoutManifest(parent: string): Promise<Uint8Array> {
  const source = path.join(parent, "zip-source");
  fs.mkdirSync(path.join(source, "base-package-abc"), { recursive: true });
  fs.writeFileSync(path.join(source, "base-package-abc", "readme.txt"), "no manifest here");
  const archive = path.join(parent, "no-manifest.zip");
  await zip(source, archive);
  return fs.readFileSync(archive);
}

test("init on an existing folder rejects and leaves the folder as it was", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "mine.txt"), "keep");

  await assert.rejects(initPackage(target, "My Package", undefined, failingDownload), /already exists/);

  assert.deepEqual(fs.readdirSync(target), ["mine.txt"]);
});

test("a failed init on a nested new path removes every folder it made", async () => {
  const parent = scratch();

  await assert.rejects(initPackage(path.join(parent, "newparent", "sub", "pkg"), "pkg", undefined, failingDownload), /offline/);

  assert.deepEqual(fs.readdirSync(parent), []);
});

test("a failed init keeps the folders that were already there", async () => {
  const parent = scratch();
  fs.mkdirSync(path.join(parent, "existing"));

  await assert.rejects(initPackage(path.join(parent, "existing", "pkg"), "pkg", undefined, failingDownload), /offline/);

  assert.deepEqual(fs.readdirSync(parent), ["existing"]);
  assert.deepEqual(fs.readdirSync(path.join(parent, "existing")), []);
});

test("a base package without manifest.json leaves nothing and the message names the target", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");
  const archive = await zipWithoutManifest(scratch());

  await assert.rejects(
    initPackage(target, "My Package", undefined, async () => ({ version: "1.0.0", zip: archive })),
    (error: Error) => error.message.includes(target) && !error.message.includes(".MyPackage-init-")
  );

  assert.deepEqual(fs.readdirSync(parent), []);
});

test("the init command exits non-zero when the folder exists", async () => {
  const parent = scratch();
  const before = process.exitCode;
  process.exitCode = undefined;

  try {
    await buildProgram().parseAsync(["node", "neoradar-cli", "init", parent]);

    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = before;
  }
});

test("the init command offers no --lat or --lon, which fed only the deleted centerPoint", () => {
  const init = buildProgram().commands.find((command) => command.name() === "init");

  const flags = init!.options.map((option) => option.long);
  assert.equal(flags.includes("--latitude"), false);
  assert.equal(flags.includes("--longitude"), false);
});
