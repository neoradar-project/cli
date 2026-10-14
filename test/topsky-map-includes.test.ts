import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// SCTFILEDATA as the item row's includes: the sector-file items the map draws whenever it is
// drawn, looked up by name in the layers the ESE step wrote. The lines are the UK vAcc's.

const SECTOR_LAYERS = {
  label: {
    items: [
      { uuid: "label-airspace-bases", name: "Airspace Bases" },
      { uuid: "label-egll-heli-route-labels", name: "EGLL Heli Route Labels" },
      { uuid: "label-a1", name: "A1" },
    ],
    features: [],
  },
  geo: { items: [{ uuid: "geo-extended-centrelines", name: "Extended centrelines" }], features: [] },
  lowAirway: {
    items: [
      { uuid: "low-airway-h10", name: "H10" },
      { uuid: "low-airway-h2", name: "H2" },
    ],
    features: [],
  },
};

async function itemsOf(maps: string[]) {
  const run = await runMaps(maps, {}, SECTOR_LAYERS);
  return { layers: run.layers, warnings: run.warnings };
}

test("a map that only names sector-file items is written, its row including them", async () => {
  const { layers } = await itemsOf([
    "MAP:Airspace Bases",
    "FOLDER:Shortcuts",
    "COLOR:Active_Map_Type_3",
    "FONTSIZE:*:.75",
    "SCTFILEDATA:FREETEXT\\Airspace Bases",
    "",
    "MAP:All Centrelines",
    "FOLDER:Shortcuts",
    "SCTFILEDATA:GEO\\Extended centrelines",
  ]);

  assert.deepEqual(layers["maps/shortcuts.geojson"].items, [
    { uuid: "airspace-bases-shortcuts", name: "Airspace Bases", includes: ["label-airspace-bases"] },
    { uuid: "all-centrelines-shortcuts", name: "All Centrelines", includes: ["geo-extended-centrelines"] },
  ]);
  assert.deepEqual(layers["maps/shortcuts.geojson"].features, []);
});

test("a map's SCTFILEDATA lines include each item once, in order, beside what it draws", async () => {
  const { layers } = await itemsOf([
    "MAP:Heli Points",
    "FOLDER:Shortcuts",
    "SCTFILEDATA:FREETEXT\\EGLL Heli Route Labels",
    "TEXT:N051.25.25.680:W000.14.24.720:Caesars Camp",
    "SCTFILEDATA:LOW AIRWAY\\H10",
    "SCTFILEDATA:LOW AIRWAY\\H2",
    "SCTFILEDATA:LOW AIRWAY\\H10",
  ]);

  const [row] = layers["maps/shortcuts.geojson"].items ?? [];
  assert.deepEqual(row.includes, ["label-egll-heli-route-labels", "low-airway-h10", "low-airway-h2"]);
  assert.equal(layers["maps/shortcuts.geojson"].features.length, 1);
});

test("a type alone includes every item of its layer", async () => {
  const { layers } = await itemsOf(["MAP:Airways", "FOLDER:Shortcuts", "SCTFILEDATA:LOW AIRWAY"]);

  assert.deepEqual(layers["maps/shortcuts.geojson"].items?.[0].includes, ["low-airway-h10", "low-airway-h2"]);
});

test("a free-text item of the sector file's own labels is named by its text", async () => {
  const { layers } = await itemsOf(["MAP:A1", "FOLDER:Shortcuts", "SCTFILEDATA:FREETEXT\\SCT2\\A1"]);

  assert.deepEqual(layers["maps/shortcuts.geojson"].items?.[0].includes, ["label-a1"]);
});

test("a name the sector file does not hold includes nothing and says so, and a map left with nothing is not written", async () => {
  const { layers, warnings } = await itemsOf(["MAP:Gone", "FOLDER:Shortcuts", "SCTFILEDATA:LOW AIRWAY\\H99"]);

  assert.equal(layers["maps/shortcuts.geojson"], undefined);
  assert.ok(warnings.some((warning) => /names "LOW AIRWAY\\H99", which the sector file does not hold/.test(warning)), warnings.join("\n"));
});

test("a type no sector-file dataset holds includes nothing and says so", async () => {
  const { warnings } = await itemsOf(["MAP:Sectors", "FOLDER:Shortcuts", "SCTFILEDATA:SECTOR\\LON_S"]);

  assert.ok(warnings.some((warning) => /names "SECTOR", a type no sector-file dataset holds/.test(warning)), warnings.join("\n"));
});

test("SCTFILEDATA/MONO includes as SCTFILEDATA does, and says the map's colour is not carried", async () => {
  const { layers, warnings } = await itemsOf(["MAP:Mono", "FOLDER:Shortcuts", "SCTFILEDATA/MONO:GEO\\Extended centrelines"]);

  assert.deepEqual(layers["maps/shortcuts.geojson"].items?.[0].includes, ["geo-extended-centrelines"]);
  assert.ok(warnings.some((warning) => /draws in its own colours, not this map's/.test(warning)), warnings.join("\n"));
});
