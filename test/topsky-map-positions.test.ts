import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import logger from "../src/helper/logger";
import { runTopSkyPipeline, TOPSKY_FOLDER } from "../src/commands/converter/topsky";
import { toMercator } from "../src/commands/converter/topsky/topsky-coords";

// A map position written as a name or as a packed token, resolved against the sector-file
// datasets the ESE step wrote before the TopSky stage runs.

const DET: [number, number] = [65000, 6670000];
const BIGNO_FIRST: [number, number] = [-400000, 6500000];
const BIGNO_SECOND: [number, number] = [900000, 7500000];
const EGLL_27R: [number, number] = [-48000, 6705000];

function point(name: string, at: [number, number]): GeoJSON.Feature {
  return { type: "Feature", geometry: { type: "Point", coordinates: at }, properties: { name } };
}

const DATASETS: Record<string, GeoJSON.Feature[]> = {
  fix: [point("BIGNO", BIGNO_FIRST), point("BIGNO", BIGNO_SECOND)],
  vor: [point("DET", DET)],
  runway: [
    {
      type: "Feature",
      geometry: { type: "LineString", coordinates: [[-53000, 6705000], EGLL_27R] },
      properties: { icao: "EGLL", name: "09L", oppositeId: "27R" },
    },
  ],
};

async function convert(lines: string[]): Promise<{ features: GeoJSON.Feature[]; warnings: string[] }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-map-positions-"));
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
    for (const [layer, features] of Object.entries(DATASETS)) {
      fs.writeFileSync(path.join(datasets, `${layer}.geojson`), JSON.stringify({ type: "FeatureCollection", features }));
    }
    fs.writeFileSync(path.join(folder, "TopSkyMaps.txt"), ["MAP:Test", "FOLDER:Lines", "COLORDEF:Grey:1:2:3", "COLOR:Grey", ...lines].join("\r\n") + "\r\n");
    await runTopSkyPipeline(root, { timezone: "UTC", only: ["maps"] });
    const file = path.join(datasets, "maps", "lines.geojson");
    const features = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as GeoJSON.FeatureCollection).features : [];
    return { features, warnings };
  } finally {
    logger.warn = original;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("a LINE between two names runs between the positions the sector file gives them", async () => {
  const run = await convert(["LINE:DET:EGLL/27R"]);

  assert.deepEqual(run.features.map((feature) => (feature.geometry as GeoJSON.MultiLineString).coordinates), [[[DET, EGLL_27R]]]);
});

test("a COORD written as a name is a vertex at that position", async () => {
  const run = await convert(["COORD:DET", "COORD:N051.00.00.000:W001.00.00.000", "COORDLINE"]);

  const expected = toMercator({ lat: 51, lon: -1 });
  assert.deepEqual(run.features.map((feature) => (feature.geometry as GeoJSON.LineString).coordinates), [[DET, expected]]);
});

test("a LINE between packed coordinates is read as the guide writes them", async () => {
  const run = await convert(["LINE:5130N00030W:N51W001"]);

  const from = toMercator({ lat: 51.5, lon: -0.5 });
  const to = toMercator({ lat: 51, lon: -1 });
  assert.deepEqual(run.features.map((feature) => (feature.geometry as GeoJSON.MultiLineString).coordinates), [[[from, to]]]);
});

test("a name the sector file does not hold draws nothing and is warned about", async () => {
  const run = await convert(["LINE:DET:NOWHERE"]);

  assert.deepEqual(run.features, []);
  assert.ok(run.warnings.some((warning) => /LINE holds neither coordinates nor names/.test(warning)), run.warnings.join("\n"));
});

test("a name at two places in the sector file is warned about, and the first is used", async () => {
  const run = await convert(["LINE:BIGNO:DET"]);

  assert.deepEqual(run.features.map((feature) => (feature.geometry as GeoJSON.MultiLineString).coordinates), [[[BIGNO_FIRST, DET]]]);
  assert.ok(run.warnings.some((warning) => /"BIGNO" is at 2 places in the sector file; the first is used/.test(warning)), run.warnings.join("\n"));
});
