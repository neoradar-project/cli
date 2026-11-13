import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zip } from "zip-a-folder";

import { initPackage } from "../src/commands/init-package";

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
    initPackage(target, "My Package", undefined, undefined, undefined, async () => {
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
    initPackage(target, "My Package", undefined, undefined, undefined, async () => {
      throw new Error("offline");
    })
  );
  const archive = await baseZip(scratch());

  await initPackage(target, "My Package", undefined, undefined, "mypkg", async () => ({ version: "1.0.0", zip: archive }));

  const manifest = JSON.parse(fs.readFileSync(path.join(target, "package", "manifest.json"), "utf-8"));
  assert.equal(manifest.namespace, "mypkg");
  assert.equal(manifest.basePackageVersion, "1.0.0");
  assert.ok(fs.existsSync(path.join(target, "package", "systems", "lists.json")));
  for (const folder of ["sector_files", "euroscope_data", "icao_data", "ASRs"]) assert.ok(fs.existsSync(path.join(target, folder)), folder);
  assert.ok(fs.existsSync(path.join(target, "config.json")));
  assert.deepEqual(fs.readdirSync(parent), ["MyPackage"]);
});
