import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { indexDatasets } from "../src/commands/indexer";

// The indexer lists layer files in the manifest; the item tables stay in the files.

function packageWith(files: Record<string, unknown>, manifest: unknown = { name: "T", mapLayers: [] }, nse?: unknown) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-indexer-"));
  const datasets = path.join(root, "datasets");
  fs.mkdirSync(path.join(datasets, "maps"), { recursive: true });
  fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));
  if (nse !== undefined) fs.writeFileSync(path.join(datasets, "nse.json"), JSON.stringify(nse));
  for (const [file, body] of Object.entries(files)) fs.writeFileSync(path.join(datasets, file), JSON.stringify(body));
  return { root, datasets };
}

function layer(name: string, uuids: string[]) {
  return {
    type: "FeatureCollection",
    name,
    origin: { kind: "topsky-maps", file: "TopSkyMaps.txt" },
    items: uuids.map((uuid) => ({ uuid, name: uuid.toUpperCase() })),
    features: uuids.map((uuid) => ({ type: "Feature", geometry: null, properties: { uuid } })),
  };
}

function manifestLayers(root: string) {
  return (JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")) as { mapLayers: Record<string, unknown>[] }).mapLayers;
}

test("a layer under maps/ is added with its folder in the source and its header's name", () => {
  const { root } = packageWith({ "maps/release-delegation-lines.geojson": layer("Release/Delegation Lines", ["a"]) });
  try {
    indexDatasets(path.join(root, "datasets"));

    assert.deepEqual(manifestLayers(root), [
      { source: "maps/release-delegation-lines", type: "geojson", name: "Release/Delegation Lines", hasLabels: false, isLabelLayer: false },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a sector-file layer is added under its own name with the label defaults it always had", () => {
  const { root } = packageWith({ "fix.geojson": layer("fix", ["fix-det"]), "label.geojson": layer("label", ["label-a"]) });
  try {
    indexDatasets(path.join(root, "datasets"));

    assert.deepEqual(manifestLayers(root), [
      { source: "fix", type: "geojson", name: "fix", hasLabels: true, isLabelLayer: false },
      { source: "label", type: "geojson", name: "label", hasLabels: false, isLabelLayer: true },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an existing manifest row is kept as it is, and a row is never removed", () => {
  const existing = { name: "T", mapLayers: [{ source: "fix", type: "geojson", name: "Fixes", zIndex: 4 }, { source: "gone", type: "geojson", name: "Gone" }] };
  const { root } = packageWith({ "fix.geojson": layer("fix", ["fix-det"]) }, existing);
  try {
    const result = indexDatasets(path.join(root, "datasets"));

    assert.deepEqual(result.added, []);
    assert.deepEqual(manifestLayers(root), existing.mapLayers);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a layer file built before the item table is not listed, and says why", () => {
  const old = { type: "FeatureCollection", features: [{ type: "Feature", geometry: null, properties: { uuid: "rmas-a" } }] };
  const { root } = packageWith({ "RMAs.geojson": old });
  try {
    const result = indexDatasets(path.join(root, "datasets"));

    assert.deepEqual(result.refused, [{ source: "RMAs", reason: "its features carry uuids and it has no items table" }]);
    assert.deepEqual(manifestLayers(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("mapItemsIndex is removed from nse.json and every other section is kept", () => {
  const { root, datasets } = packageWith({}, undefined, { position: [{ name: "LON" }], mapItemsIndex: { fix: [] } });
  try {
    indexDatasets(datasets);

    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(datasets, "nse.json"), "utf8")), { position: [{ name: "LON" }] });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a procedure section an older build left in nse.json is removed, because the packaged nse carries only position", () => {
  const { root, datasets } = packageWith({}, undefined, { position: [{ name: "LON" }], procedure: [{ icao: "EGLL", name: "BPK7G" }] });
  try {
    indexDatasets(datasets);

    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(datasets, "nse.json"), "utf8")), { position: [{ name: "LON" }] });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
