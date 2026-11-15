import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zip } from "zip-a-folder";

import { initPackage } from "../src/commands/init-package";
import { isSafeSegment } from "../src/helper/path-safety";
import { buildProgram } from "../src/program";

function scratch(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-init-"));
}

async function baseZip(parent: string, manifest: object = { name: "base", version: "1.0.0" }): Promise<Uint8Array> {
  const source = path.join(parent, "zip-source");
  fs.mkdirSync(path.join(source, "base-package-abc", "systems"), { recursive: true });
  fs.writeFileSync(path.join(source, "base-package-abc", "manifest.json"), JSON.stringify(manifest));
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

// The 1.1.1 base manifest as shipped; init's output must keep exactly its keys, with no centerPoint or lastActiveProfile.
const BASE_MANIFEST_1_1_1 = {
  $schema: "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/package/manifest.schema.json",
  id: "",
  name: "",
  version: "1.1.1",
  description: "",
  namespace: "",
  createdAt: "",
  mapLayers: [],
  fonts: [],
};

test("init writes the keys of the base manifest, and no centerPoint or lastActiveProfile", async () => {
  const parent = scratch();
  const target = path.join(parent, "MyPackage");
  const archive = await baseZip(scratch(), BASE_MANIFEST_1_1_1);

  await initPackage(target, "My Package", undefined, async () => ({ version: "1.1.1", zip: archive }));

  const manifest = JSON.parse(fs.readFileSync(path.join(target, "package", "manifest.json"), "utf-8"));
  assert.equal("centerPoint" in manifest, false);
  assert.equal("lastActiveProfile" in manifest, false);
  assert.deepEqual(Object.keys(manifest).sort(), Object.keys(BASE_MANIFEST_1_1_1).sort());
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

async function initNamed(name: string, namespace: string | undefined): Promise<{ parent: string; target: string }> {
  const parent = scratch();
  const target = path.join(parent, "Pkg");
  const archive = await baseZip(scratch());
  await initPackage(target, name, namespace, async () => ({ version: "1.0.0", zip: archive }));
  return { parent, target };
}

const manifestNamespace = (target: string): string => JSON.parse(fs.readFileSync(path.join(target, "package", "manifest.json"), "utf-8")).namespace;

test("init_NameWithUnsafeCharacters_DerivesANamespaceTheClientAccepts", async () => {
  for (const [name, expected] of [
    ["A/B", "a_b"],
    ["X: Y", "x_y"],
    [".foo", "foo"],
    ["Evil.app", "evil"],
    ["My Package", "my_package"],
    ["_Test", "_test"],
    ["Foo ", "foo_"],
  ]) {
    const { target } = await initNamed(name, undefined);
    assert.equal(manifestNamespace(target), expected, name);
    assert.ok(isSafeSegment(manifestNamespace(target)), name);
  }
});

test("init_NameWithNothingSafeToKeep_RefusesAndCreatesNothing", async () => {
  const parent = scratch();
  const archive = await baseZip(scratch());
  await assert.rejects(
    initPackage(path.join(parent, "Pkg"), "///", undefined, async () => ({ version: "1.0.0", zip: archive })),
    /namespace/
  );
  assert.deepEqual(fs.readdirSync(parent), []);
});

test("init_ExplicitUnsafeNamespace_RefusesAndCreatesNothing", async () => {
  for (const namespace of ["a/b", "x:y", ".hidden", "egxx.", "evil.app"]) {
    const parent = scratch();
    const archive = await baseZip(scratch());
    await assert.rejects(
      initPackage(path.join(parent, "Pkg"), "Fine Name", namespace, async () => ({ version: "1.0.0", zip: archive })),
      /namespace/,
      namespace
    );
    assert.deepEqual(fs.readdirSync(parent), [], namespace);
  }
});

test("init_DerivedNamespace_IsPrintedSoACollisionIsSeen", async () => {
  const lines: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    await initNamed("A/B", undefined);
  } finally {
    process.stderr.write = original;
  }
  assert.ok(lines.some((line) => line.includes("a_b") && /namespace/i.test(line)), lines.join("|"));
});

test("the init command offers no --lat or --lon, which fed only the deleted centerPoint", () => {
  const init = buildProgram().commands.find((command) => command.name() === "init");

  const flags = init!.options.map((option) => option.long);
  assert.equal(flags.includes("--latitude"), false);
  assert.equal(flags.includes("--longitude"), false);
});
