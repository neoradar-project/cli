import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// OVERRIDE_SCT_MAP:Folder[\Map] as listed false on the items it names, sector-file or TopSky. The
// UK file has none, so the lines are small hand-written cases in the guide's syntax.

const DRAWN = ["COLOR:Active_Map_Type_3", "LINE:N051.00.00.000:W001.00.00.000:N051.10.00.000:W001.00.00.000"];
const POINT = { type: "Point" as const, coordinates: [0, 0] };

const SECTOR_LAYERS = {
  sid: {
    items: [
      { uuid: "sid-abc1a", name: "ABC1A" },
      { uuid: "sid-def2b", name: "DEF2B" },
    ],
    features: [],
  },
  highAirway: { items: [{ uuid: "high-airway-l10", name: "L10" }], features: [] },
  label: {
    items: [
      { uuid: "label-airspace-bases", name: "Airspace Bases" },
      { uuid: "label-a1", name: "A1" },
      { uuid: "label-a2", name: "A2" },
    ],
    features: [
      { type: "Feature" as const, geometry: POINT, properties: { uuid: "label-airspace-bases", section: "Airspace Bases" } },
      { type: "Feature" as const, geometry: POINT, properties: { uuid: "label-a1" } },
      { type: "Feature" as const, geometry: POINT, properties: { uuid: "label-a2" } },
    ],
  },
};

const listedOf = (items: { uuid: string; listed?: unknown }[] | undefined) => (items ?? []).map((item) => [item.uuid, item.listed ?? true]);

test("OVERRIDE_SCT_MAP:SID\\Map unlists that sector-file item, and the folder alone every item of the layer", async () => {
  const one = await runMaps(["OVERRIDE_SCT_MAP:SID\\ABC1A", "MAP:Other", "FOLDER:Test", ...DRAWN], {}, SECTOR_LAYERS);
  assert.deepEqual(listedOf(one.datasets.sid.items), [["sid-abc1a", false], ["sid-def2b", true]]);

  const all = await runMaps(["OVERRIDE_SCT_MAP:SID", "MAP:Other", "FOLDER:Test", ...DRAWN], {}, SECTOR_LAYERS);
  assert.deepEqual(listedOf(all.datasets.sid.items), [["sid-abc1a", false], ["sid-def2b", false]]);
});

test("the Maps Window's AIRWAYS H folder is the high airways layer", async () => {
  const run = await runMaps(["OVERRIDE_SCT_MAP:AIRWAYS H\\L10", "MAP:Other", "FOLDER:Test", ...DRAWN], {}, SECTOR_LAYERS);

  assert.deepEqual(run.datasets.highAirway.items, [{ uuid: "high-airway-l10", name: "L10", listed: false }]);
});

test("FREE TEXT names a free-text group, and FREE TEXT\\SCT2 the sector file's own labels", async () => {
  const group = await runMaps(["OVERRIDE_SCT_MAP:FREE TEXT\\Airspace Bases", "MAP:Other", "FOLDER:Test", ...DRAWN], {}, SECTOR_LAYERS);
  assert.deepEqual(listedOf(group.datasets.label.items), [["label-airspace-bases", false], ["label-a1", true], ["label-a2", true]]);

  const own = await runMaps(["OVERRIDE_SCT_MAP:FREE TEXT\\SCT2", "MAP:Other", "FOLDER:Test", ...DRAWN], {}, SECTOR_LAYERS);
  assert.deepEqual(listedOf(own.datasets.label.items), [["label-airspace-bases", true], ["label-a1", false], ["label-a2", false]]);

  const text = await runMaps(["OVERRIDE_SCT_MAP:FREE TEXT\\SCT2\\A2", "MAP:Other", "FOLDER:Test", ...DRAWN], {}, SECTOR_LAYERS);
  assert.deepEqual(listedOf(text.datasets.label.items), [["label-airspace-bases", true], ["label-a1", true], ["label-a2", false]]);
});

test("OVERRIDE_SCT_MAP unlists a TopSky map or a whole folder, AUTO included, wherever the line stands", async () => {
  const run = await runMaps(
    ["MAP:One", "FOLDER:Test", ...DRAWN, "MAP:Two", "FOLDER:Test", ...DRAWN, "MAP:Auto", "ACTIVE:1", ...DRAWN, "OVERRIDE_SCT_MAP:Test\\two", "OVERRIDE_SCT_MAP:AUTO"],
    {},
    SECTOR_LAYERS
  );

  assert.deepEqual(listedOf(run.layers["maps/test.geojson"].items), [["one-test", true], ["two-test", false]]);
  assert.deepEqual(run.layers["maps/auto.geojson"].items, [{ uuid: "auto-auto", name: "Auto", showWhen: [], listed: false }]);
});

test("a name nothing holds is warned of with its line, and unlists nothing", async () => {
  const run = await runMaps(
    ["OVERRIDE_SCT_MAP:SID\\XYZ9Z", "OVERRIDE_SCT_MAP:Nowhere\\Map", "OVERRIDE_SCT_MAP:STAR", "OVERRIDE_SCT_MAP:", "MAP:Other", "FOLDER:Test", ...DRAWN],
    {},
    SECTOR_LAYERS
  );

  assert.ok(run.warnings.some((warning) => /names "SID\\XYZ9Z", which datasets\/sid.geojson does not hold/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /names "Nowhere\\Map", which is no sector-file folder and no map or folder of the maps files/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /names the sector-file folder "STAR", and there is no datasets\/star.geojson/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /OVERRIDE_SCT_MAP needs a folder/.test(warning)), run.warnings.join("\n"));
  assert.deepEqual(listedOf(run.datasets.sid.items), [["sid-abc1a", true], ["sid-def2b", true]]);
});
