import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { itemsFromFeatures, layerSlug, readLayerHeader } from "../src/helper/layer-file";
import { generateGeoJsonFilesForType, getFeatureName } from "../src/utils";

// The layer file: its header, its item table, and what a reader refuses. Each test is named for
// what it pins.

interface Layer {
  type: string;
  name?: string;
  origin?: { kind: string; file?: string; version?: string };
  items?: { uuid: string; name: string }[];
  features: GeoJSON.Feature[];
}

test("the slug is lowercase with every run of anything but a letter or digit one dash", () => {
  assert.equal(layerSlug("Release/Delegation Lines"), "release-delegation-lines");
  assert.equal(layerSlug("SMAA/FAVA"), "smaa-fava");
  assert.equal(layerSlug("  AUTO "), "auto");
});

test("a sector-file layer gets a header with one item row per uuid ahead of its features, and a label's value becomes text", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-layer-file-sct-"));
  try {
    const features: GeoJSON.Feature[] = [
      { type: "Feature", geometry: { type: "Point", coordinates: [1, 2] }, properties: { type: "label", value: "\"A1\"", uuid: "label-a1" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [3, 4] }, properties: { type: "label", value: "R", section: "R", uuid: "label-r" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [5, 6] }, properties: { type: "label", value: " R ", section: " R ", uuid: "label-r" } },
    ];
    await generateGeoJsonFilesForType(dir, "label", features, "UK.sct");

    const layer = JSON.parse(fs.readFileSync(path.join(dir, "label.geojson"), "utf8")) as Layer;
    assert.deepEqual(Object.keys(layer), ["type", "name", "origin", "items", "features"]);
    assert.equal(layer.name, "label");
    assert.deepEqual(layer.origin, { kind: "sector-file", file: "UK.sct" });
    assert.deepEqual(layer.items, [
      { uuid: "label-a1", name: "A1" },
      { uuid: "label-r", name: "R" },
    ]);
    assert.deepEqual(layer.features.map((feature) => feature.properties?.text), ["A1", "R", " R "]);
    assert.ok(layer.features.every((feature) => !("value" in (feature.properties ?? {}))));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a feature with no uuid gets no item row", () => {
  const features: GeoJSON.Feature[] = [
    { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { type: "fix", name: "LOGAN" } },
    { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { type: "fix", name: "DET", uuid: "fix-det" } },
  ];

  assert.deepEqual(itemsFromFeatures(features, getFeatureName), [{ uuid: "fix-det", name: "DET" }]);
});

function writeTemp(body: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-layer-header-"));
  const file = path.join(dir, "layer.geojson");
  fs.writeFileSync(file, body, "utf8");
  return file;
}

test("a layer file with uuids and no item table is refused as one built before the table existed", () => {
  const file = writeTemp(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", geometry: null, properties: { uuid: "a" } }] }));

  assert.match(readLayerHeader(file).refusal ?? "", /uuids and it has no items table/);
});

test("a layer file whose item table comes after its features is refused", () => {
  const file = writeTemp(JSON.stringify({ type: "FeatureCollection", features: [], items: [] }));

  assert.match(readLayerHeader(file).refusal ?? "", /items table comes after its features/);
});

test("a layer file with no uuid anywhere needs no item table", () => {
  const file = writeTemp(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", geometry: null, properties: { tags: ["stand"] } }], name: "zones" }));

  assert.deepEqual(readLayerHeader(file), { name: "zones", hasItems: false, items: [], refusal: null });
});

test("a sector-file label item is named by its text without the sector file's quotes or spaces", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-layer-file-sct-"));
  try {
    const features: GeoJSON.Feature[] = [
      { type: "Feature", geometry: { type: "Point", coordinates: [1, 2] }, properties: { type: "label", value: "\" L \"", uuid: "label-l" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [3, 4] }, properties: { type: "label", value: "\"L\"", uuid: "label-l" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [5, 6] }, properties: { type: "label", value: "Caesars Camp", section: "EGLL VRPs", uuid: "label-egll-vrps" } },
    ];
    await generateGeoJsonFilesForType(dir, "label", features, "UK.sct");

    const layer = JSON.parse(fs.readFileSync(path.join(dir, "label.geojson"), "utf8")) as Layer;
    assert.deepEqual(layer.items, [
      { uuid: "label-l", name: "L" },
      { uuid: "label-egll-vrps", name: "EGLL VRPs" },
    ]);
    assert.deepEqual(layer.features.map((feature) => feature.properties?.text), [" L ", "L", "Caesars Camp"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
