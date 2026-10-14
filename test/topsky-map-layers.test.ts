import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import logger from "../src/helper/logger";
import { runTopSkyPipeline, TOPSKY_FOLDER } from "../src/commands/converter/topsky";

// Where the maps stage writes a TopSky folder, and the header it gives it.

interface Layer {
  type: string;
  name?: string;
  origin?: { kind: string; file?: string; version?: string };
  items?: { uuid: string; name: string }[];
  features: GeoJSON.Feature[];
}

async function convertMaps(files: Record<string, string[]>): Promise<{ layers: Record<string, Layer>; keys: Record<string, string[]>; warnings: string[] }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-layer-file-"));
  const warnings: string[] = [];
  const original = logger.warn;
  logger.warn = ((message: unknown) => {
    warnings.push(String(message));
    return logger;
  }) as typeof logger.warn;
  try {
    const folder = path.join(root, TOPSKY_FOLDER);
    const datasets = path.join(root, "package", "datasets");
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(datasets, { recursive: true });
    for (const [name, lines] of Object.entries(files)) {
      fs.writeFileSync(path.join(folder, name), lines.join("\r\n") + "\r\n", "utf8");
    }
    await runTopSkyPipeline(root, { timezone: "UTC", only: ["maps"] });

    const layers: Record<string, Layer> = {};
    const keys: Record<string, string[]> = {};
    for (const file of fs.readdirSync(datasets, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".geojson")) continue;
      const parsed = JSON.parse(fs.readFileSync(path.join(datasets, file), "utf8")) as Layer;
      const name = file.replace(/\\/g, "/");
      layers[name] = parsed;
      keys[name] = Object.keys(parsed);
    }
    return { layers, keys, warnings };
  } finally {
    logger.warn = original;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const RELEASE_LINE = [
  "MAP:Gatwick Release",
  "FOLDER:Release/Delegation Lines",
  "COLOR:Active_Map_Type_4",
  "LINE:N051.10.00.000:W000.10.00.000:N051.11.00.000:W000.11.00.000",
  "MAP:Heathrow Release",
  "FOLDER:Release/Delegation Lines",
  "COLOR:Active_Map_Type_4",
  "LINE:N051.20.00.000:W000.20.00.000:N051.21.00.000:W000.21.00.000",
];

test("a TopSky folder is written to maps/<slug>.geojson, named as the vAcc wrote it", async () => {
  const run = await convertMaps({ "TopSkyMaps.txt": RELEASE_LINE });

  assert.deepEqual(Object.keys(run.layers), ["maps/release-delegation-lines.geojson"]);
  const layer = run.layers["maps/release-delegation-lines.geojson"];
  assert.equal(layer.name, "Release/Delegation Lines");
  assert.deepEqual(layer.origin, { kind: "topsky-maps", file: "TopSkyMaps.txt" });
});

test("a TopSky layer has one item row per map, and the header comes before the features", async () => {
  const run = await convertMaps({ "TopSkyMaps.txt": [...RELEASE_LINE, "MAP:Gatwick Release", "FOLDER:Release/Delegation Lines", "LINE:N051.12.00.000:W000.10.00.000:N051.13.00.000:W000.11.00.000"] });

  const file = "maps/release-delegation-lines.geojson";
  assert.deepEqual(run.layers[file].items, [
    { uuid: "gatwick-release-release-delegation-lines", name: "Gatwick Release" },
    { uuid: "heathrow-release-release-delegation-lines", name: "Heathrow Release" },
  ]);
  assert.deepEqual(run.keys[file], ["type", "name", "origin", "items", "features"]);
});

test("TopSky's //VERSION: string is the header's origin version", async () => {
  const run = await convertMaps({ "TopSkyMaps.txt": ["//VERSION:UK 2026/10", ...RELEASE_LINE] });

  assert.equal(run.layers["maps/release-delegation-lines.geojson"].origin?.version, "UK 2026/10");
});

test("TopSkyMapsLocal.txt is the LMAPS folder, written to maps/local.geojson", async () => {
  const run = await convertMaps({ "TopSkyMaps.txt": RELEASE_LINE, "TopSkyMapsLocal.txt": RELEASE_LINE.slice(0, 4) });

  assert.deepEqual(Object.keys(run.layers).sort(), ["maps/local.geojson", "maps/release-delegation-lines.geojson"]);
  assert.equal(run.layers["maps/local.geojson"].name, "LMAPS");
  assert.equal(run.layers["maps/local.geojson"].origin?.file, "TopSkyMapsLocal.txt");
  assert.equal(run.layers["maps/release-delegation-lines.geojson"].features.length, 2);
});

test("two folders that slug to one file name are both refused, by name, and neither is written", async () => {
  const other = ["MAP:Other", "FOLDER:Release - Delegation Lines", "LINE:N051.30.00.000:W000.30.00.000:N051.31.00.000:W000.31.00.000"];
  const run = await convertMaps({ "TopSkyMaps.txt": [...RELEASE_LINE, ...other] });

  assert.deepEqual(Object.keys(run.layers), []);
  const refusal = run.warnings.find((warning) => /would both be written/.test(warning));
  assert.ok(refusal, run.warnings.join("\n"));
  assert.match(refusal!, /"Release\/Delegation Lines" and "Release - Delegation Lines"/);
  assert.match(refusal!, /maps\/release-delegation-lines\.geojson/);
});

test("a map's uuid is its name and folder slugged as a file name is, so a folder's slash is no part of it", async () => {
  const run = await convertMaps({ "TopSkyMaps.txt": ["MAP:Farnborough RMA (LL East)", "FOLDER:SMAA/FAVA", "LINE:N051.10.00.000:W000.10.00.000:N051.11.00.000:W000.11.00.000"] });

  const layer = run.layers["maps/smaa-fava.geojson"];
  assert.deepEqual(layer.items, [{ uuid: "farnborough-rma-ll-east-smaa-fava", name: "Farnborough RMA (LL East)" }]);
  assert.deepEqual(layer.features.map((feature) => feature.properties?.uuid), ["farnborough-rma-ll-east-smaa-fava"]);
});

test("two maps whose names slug to one uuid are both refused, by name, and neither is written", async () => {
  const line = "LINE:N051.10.00.000:W000.10.00.000:N051.11.00.000:W000.11.00.000";
  const run = await convertMaps({ "TopSkyMaps.txt": ["MAP:Heathrow (East)", "FOLDER:RMAs", line, "MAP:Heathrow East", "FOLDER:RMAs", line, "MAP:Birmingham", "FOLDER:RMAs", line] });

  assert.deepEqual(run.layers["maps/rmas.geojson"].items, [{ uuid: "birmingham-rmas", name: "Birmingham" }]);
  assert.equal(run.layers["maps/rmas.geojson"].features.length, 1);
  const refusal = run.warnings.find((warning) => /would both be the item/.test(warning));
  assert.ok(refusal, run.warnings.join("\n"));
  assert.match(refusal!, /"RMAs\\Heathrow \(East\)" and "RMAs\\Heathrow East"/);
  assert.match(refusal!, /heathrow-east-rmas/);
});
