import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Ora } from "ora";

import { cliParseSingleSCT } from "../src/commands/converter/sct";

// What the SCT step writes for an airway.

const SCT = [
  "[INFO]",
  "Test",
  "TEST_CTR",
  "EGTT",
  "N051.28.39.000",
  "W000.27.41.000",
  "60",
  "38",
  "0",
  "1",
  "",
  "[VOR]",
  "BIG 115.100 N051.19.51.150 E000.02.05.320",
  "DET 117.300 N051.18.14.120 E000.35.49.920",
  "",
  "[LOW AIRWAY]",
  "L9 N051.19.51.150 E000.02.05.320 N051.18.14.120 E000.35.49.920",
  "",
];

const quietSpinner = { text: "", info() {}, warn() {}, fail() {}, succeed() {} } as unknown as Ora;

test("an airway is written once, as its segments in EPSG:3857, and never again in longitude and latitude", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-sct-airways-"));
  try {
    const sct = path.join(dir, "Test.sct");
    fs.writeFileSync(sct, SCT.join("\r\n"), "utf8");
    await cliParseSingleSCT(quietSpinner, sct, "all");

    const layer = JSON.parse(fs.readFileSync(path.join(dir, "all.geojson"), "utf8")) as GeoJSON.FeatureCollection;
    const airways = layer.features.filter((feature) => feature.properties?.type === "lowAirway");
    assert.deepEqual(airways.map((feature) => feature.geometry.type), ["LineString"]);
    const [from, to] = (airways[0].geometry as GeoJSON.LineString).coordinates;
    assert.ok(Math.abs(from[1]) > 6_000_000 && Math.abs(to[1]) > 6_000_000, JSON.stringify(airways[0].geometry));
    assert.equal(airways[0].properties?.uuid, "low-airway-l9");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
