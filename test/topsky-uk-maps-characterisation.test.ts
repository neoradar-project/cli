import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { runTopSkyPipeline, TOPSKY_FOLDER } from "../src/commands/converter/topsky";
import { itemsFromFeatures } from "../src/helper/layer-file";
import { sectorItemName } from "../src/utils";

// What the maps stage writes for the UK file, one row per feature, frozen. A change to the maps
// converter moves only the rows it means to; set NEORADAR_UPDATE_TOPSKY_MAPS_GOLDEN=1 to rewrite
// the fixture and list the moved rows in the commit. Skipped when @sectorsrc is absent, as
// topsky-uk-folder.test.ts is.
function findSectorSource(): string | null {
  const fromEnv = process.env.NEORADAR_SECTORSRC_DIR;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  let at = path.resolve(__dirname, "..");
  for (let up = 0; up < 6; up++) {
    const candidate = path.join(at, "Packages");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(at);
    if (parent === at) break;
    at = parent;
  }
  return null;
}

const SECTOR_SOURCE = findSectorSource();
const FOLDER = SECTOR_SOURCE ? path.join(SECTOR_SOURCE, "UK-Sector-File", "topsky") : null;
const HAVE_FOLDER = Boolean(FOLDER && fs.existsSync(path.join(FOLDER, "TopSkyMaps.txt")));

// The compiled test sits in dist-test/test; the fixture stays beside the source.
const FIXTURE = path.resolve(
  __dirname,
  "..",
  "..",
  "test",
  "fixtures",
  "topsky-uk-maps-characterisation.txt"
);

// The files the maps stage reads. A settings file is copied so the run sees what a package build
// sees; one that is absent is left out.
const SOURCES = ["TopSkyMaps.txt", "TopSkyMapsLocal.txt", "TopSkySettings.txt", "TopSkySettingsLocal.txt"];
const UK_DATASETS = SECTOR_SOURCE ? path.join(SECTOR_SOURCE, "UK-Sector-File", "package", "datasets") : null;
const POINT_DATASETS = ["fix", "vor", "ndb", "airport", "runway"];
// The sector-file layers the UK's SCTFILEDATA lines name, given the item tables a full convert writes.
const INCLUDED_DATASETS = ["label", "geo", "lowAirway"];

// Every property but the three the row already names, keys sorted at every depth, so a change to
// any drawing property moves its row.
function drawn(properties: Record<string, unknown>): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return Object.fromEntries(entries.map(([key, inner]) => [key, sorted(inner)]));
    }
    return value;
  };
  const rest = Object.fromEntries(Object.entries(properties).filter(([key]) => !["name", "type", "uuid"].includes(key)));
  return JSON.stringify(sorted(rest));
}

function vertices(geometry: GeoJSON.Geometry): number {
  if (geometry.type === "Point") return 1;
  if (geometry.type === "LineString") return geometry.coordinates.length;
  if (geometry.type === "MultiLineString" || geometry.type === "Polygon") {
    return geometry.coordinates.reduce((sum, part) => sum + part.length, 0);
  }
  return 0;
}

function row(file: string, feature: GeoJSON.Feature): string {
  const properties = feature.properties ?? {};
  const geometry = feature.geometry;
  const coordinates = "coordinates" in geometry ? geometry.coordinates : [];
  const hash = crypto.createHash("sha1").update(JSON.stringify(coordinates)).digest("hex").slice(0, 12);
  return [
    file,
    properties.uuid,
    `name=${properties.name}`,
    `type=${properties.type}`,
    geometry.type,
    `vertices=${vertices(geometry)}`,
    `hash=${hash}`,
    `drawn=${drawn(properties)}`,
  ].join(" | ");
}

async function produce(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-topsky-uk-maps-"));
  try {
    const folder = path.join(root, TOPSKY_FOLDER);
    const datasets = path.join(root, "package", "datasets");
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(datasets, { recursive: true });
    for (const name of SOURCES) {
      const source = path.join(FOLDER!, name);
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(folder, name));
    }
    // The sector-file datasets a map position written as a name is looked up in, as a full
    // convert has them when the TopSky stage runs.
    for (const layer of POINT_DATASETS) {
      const source = path.join(UK_DATASETS!, `${layer}.geojson`);
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(datasets, `${layer}.geojson`));
    }
    for (const layer of INCLUDED_DATASETS) {
      const source = path.join(UK_DATASETS!, `${layer}.geojson`);
      if (!fs.existsSync(source)) continue;
      const features = (JSON.parse(fs.readFileSync(source, "utf8")) as GeoJSON.FeatureCollection).features;
      const items = itemsFromFeatures(features, sectorItemName);
      fs.writeFileSync(path.join(datasets, `${layer}.geojson`), JSON.stringify({ type: "FeatureCollection", items, features }));
    }

    const result = await runTopSkyPipeline(root, { timezone: "UTC", only: ["maps"] });

    const rows: string[] = [];
    const files = fs
      .readdirSync(datasets, { recursive: true, encoding: "utf8" })
      .map((file) => file.replace(/\\/g, "/"))
      .filter((file) => file.startsWith("maps/") && file.endsWith(".geojson"))
      .sort();
    let features = 0;
    for (const file of files) {
      const layer = JSON.parse(fs.readFileSync(path.join(datasets, file), "utf8")) as GeoJSON.FeatureCollection & {
        name?: string;
        origin?: { kind: string; file?: string; version?: string };
        items?: ({ uuid: string; name: string } & Record<string, unknown>)[];
        conditions?: Record<string, unknown>;
      };
      const origin = layer.origin ? [layer.origin.kind, layer.origin.file, layer.origin.version].filter(Boolean).join(",") : "none";
      rows.push([file, "header", `name=${layer.name}`, `origin=${origin}`, `items=${layer.items?.length ?? "none"}`, `keys=${Object.keys(layer).join(",")}`].join(" | "));
      for (const [name, condition] of Object.entries(layer.conditions ?? {})) {
        rows.push([file, "condition", name, JSON.stringify(condition)].join(" | "));
      }
      for (const item of layer.items ?? []) {
        const rest = Object.entries(item)
          .filter(([key]) => key !== "uuid")
          .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`);
        rows.push([file, "item", item.uuid, ...rest].join(" | "));
      }
      features += layer.features.length;
      for (const feature of layer.features) rows.push(row(file, feature));
    }
    const summary = `# files=${files.length} | features=${features} | warnings=${result.warnings}`;
    return [summary, ...rows].join("\n") + "\n";
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("the UK maps file converts to exactly the frozen rows", { skip: !HAVE_FOLDER }, async () => {
  const produced = await produce();

  if (process.env.NEORADAR_UPDATE_TOPSKY_MAPS_GOLDEN === "1") {
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(FIXTURE, produced, "utf8");
  }

  assert.ok(fs.existsSync(FIXTURE), `the fixture ${FIXTURE} is missing`);
  const frozen = fs.readFileSync(FIXTURE, "utf8").replace(/\r\n/g, "\n");
  const producedRows = produced.split("\n");
  const frozenRows = frozen.split("\n");
  const moved = producedRows.filter((line) => !frozenRows.includes(line));
  const gone = frozenRows.filter((line) => !producedRows.includes(line));
  assert.deepEqual({ moved, gone }, { moved: [], gone: [] });
  assert.equal(produced, frozen, "the rows are the same but their order moved");
});
