import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// The special folders (ARTCC HIGH, ARTCC, ARTCC LOW, GEO, SID, STAR, FREE TEXT): TopSky lists none
// of their maps and draws each with the sector-file item of the same name. The UK file has none,
// so the lines are small hand-written cases from the guide's own example, a SID named ABC1A.

const DRAWN = ["COLOR:Active_Map_Type_3", "LINE:N051.00.00.000:W001.00.00.000:N051.10.00.000:W001.00.00.000"];

const SECTOR_LAYERS = {
  sid: {
    items: [
      { uuid: "sid-abc1a", name: "ABC1A" },
      { uuid: "sid-def2b", name: "DEF2B" },
    ],
    features: [],
  },
  label: {
    items: [
      { uuid: "label-airspace-bases", name: "Airspace Bases" },
      { uuid: "label-a1", name: "A1" },
    ],
    features: [
      { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [0, 0] }, properties: { uuid: "label-airspace-bases", section: "Airspace Bases" } },
      { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [0, 0] }, properties: { uuid: "label-a1" } },
    ],
  },
};

test("a SID folder map is an unlisted item, and the SID of its name includes it", async () => {
  const run = await runMaps(["MAP:ABC1A", "FOLDER:SID", ...DRAWN], {}, SECTOR_LAYERS);

  assert.deepEqual(run.layers["maps/sid.geojson"].items, [{ uuid: "abc1a-sid", name: "ABC1A", listed: false }]);
  assert.deepEqual(run.datasets.sid.items, [
    { uuid: "sid-abc1a", name: "ABC1A", includes: ["abc1a-sid"] },
    { uuid: "sid-def2b", name: "DEF2B" },
  ]);
  assert.deepEqual(run.warnings, []);
});

test("a FREE TEXT folder map is included by the free-text group of its name", async () => {
  const run = await runMaps(["MAP:Airspace Bases", "FOLDER:FREE TEXT", "COLOR:Active_Map_Type_3", "TEXT:N051.00.00.000:W001.00.00.000:FL45"], {}, SECTOR_LAYERS);

  assert.deepEqual(run.layers["maps/free-text.geojson"].items, [{ uuid: "airspace-bases-free-text", name: "Airspace Bases", listed: false }]);
  assert.deepEqual(run.datasets.label.items![0], { uuid: "label-airspace-bases", name: "Airspace Bases", includes: ["airspace-bases-free-text"] });
});

test("a special folder map with no sector-file item of its name is warned of, and still written unlisted", async () => {
  const run = await runMaps(["MAP:XYZ9Z", "FOLDER:SID", ...DRAWN, "MAP:EGLL", "FOLDER:STAR", ...DRAWN], {}, SECTOR_LAYERS);

  assert.deepEqual(run.layers["maps/sid.geojson"].items, [{ uuid: "xyz9z-sid", name: "XYZ9Z", listed: false }]);
  assert.ok(run.warnings.some((warning) => /map "XYZ9Z" in folder "SID" is drawn with the sector-file item of its name, and datasets\/sid.geojson holds no item of that name/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /map "EGLL" in folder "STAR" .* there is no datasets\/star.geojson/.test(warning)), run.warnings.join("\n"));
  assert.deepEqual(run.datasets.sid.items!.map((item) => item.includes ?? null), [null, null]);
});

test("an automatic map in a special folder is warned of, as the guide forbids it", async () => {
  const run = await runMaps(["MAP:ABC1A", "FOLDER:SID", "ACTIVE:1", ...DRAWN, "MAP:Regions", "FOLDER:REGIONS", "ACTIVE:1", ...DRAWN], {}, SECTOR_LAYERS);

  assert.ok(run.warnings.some((warning) => /map "ABC1A" has an ACTIVE line in folder "SID", where TopSky does not allow an automatic map/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /map "Regions" has an ACTIVE line in folder "REGIONS"/.test(warning)), run.warnings.join("\n"));
  assert.deepEqual(run.layers["maps/sid.geojson"].items, [{ uuid: "abc1a-sid", name: "ABC1A", showWhen: [], listed: false }]);
  assert.deepEqual(run.layers["maps/regions.geojson"].items, [{ uuid: "regions-regions", name: "Regions", showWhen: [] }], "REGIONS is no special folder");
});

test("a run leaves no include an earlier run wrote whose map has gone", async () => {
  const stale = { sid: { items: [{ uuid: "sid-abc1a", name: "ABC1A", includes: ["gone-sid"], listed: false }], features: [] } };
  const run = await runMaps(["MAP:Other", "FOLDER:Test", ...DRAWN], {}, stale);

  assert.deepEqual(run.datasets.sid.items, [{ uuid: "sid-abc1a", name: "ABC1A" }]);
});

test("a TopSkyMapsLocal.txt map is in LMAPS whatever folder it names, so a SID folder there is not special", async () => {
  const run = await runMaps(["MAP:Placeholder", "FOLDER:Test", ...DRAWN], { "TopSkyMapsLocal.txt": ["MAP:ABC1A", "FOLDER:SID", ...DRAWN] }, SECTOR_LAYERS);

  assert.deepEqual(run.layers["maps/local.geojson"].items, [{ uuid: "abc1a-sid", name: "ABC1A" }]);
  assert.equal(run.datasets.sid.items![0].includes, undefined);
});
