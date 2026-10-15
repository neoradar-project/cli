import test from "node:test";
import assert from "node:assert/strict";

import { buildLayerFile, LayerItem } from "../src/helper/layer-file";
import { runMaps } from "./topsky-map-run";

// The header's conditions: every showWhen used two or more times in one layer file is written once,
// named when-<the uuid of the first item using it>, and each use names it.

const TC = ["==", "myPosition", "TC"];
const RUNWAY = ["has", "arrivalRunways", "EGLL09L"];
const ORIGIN = { kind: "topsky-maps" as const, file: "TopSkyMaps.txt" };

const drawing = (uuid: string, showWhen?: unknown): GeoJSON.Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [0, 0] },
  properties: { uuid, ...(showWhen !== undefined ? { showWhen } : {}) },
});

test("a condition two items share moves to the header under the first item's uuid, and a unique one stays inline", () => {
  const items: LayerItem[] = [
    { uuid: "a", name: "A", showWhen: TC },
    { uuid: "b", name: "B", showWhen: RUNWAY },
    { uuid: "c", name: "C", showWhen: ["==", "myPosition", "TC"] },
  ];
  const file = buildLayerFile({ name: "Test", origin: ORIGIN, items }, [drawing("a"), drawing("b"), drawing("c")]);

  assert.deepEqual(file.conditions, { "when-a": TC });
  assert.deepEqual(file.items.map((item) => item.showWhen), ["$when-a", RUNWAY, "$when-a"]);
  assert.deepEqual(Object.keys(file), ["type", "name", "origin", "conditions", "items", "features"]);
});

test("conditions written with their object keys in another order are one condition", () => {
  const within = (first: "from" | "start") =>
    first === "from"
      ? ["within", "UTC", { from: "0101", to: "1231", days: "0", start: "07:00", end: "17:00" }]
      : ["within", "UTC", { start: "07:00", end: "17:00", days: "0", to: "1231", from: "0101" }];
  const file = buildLayerFile(
    { name: "Test", origin: ORIGIN, items: [{ uuid: "a", name: "A", showWhen: within("from") }, { uuid: "b", name: "B", showWhen: within("start") }] },
    [drawing("a"), drawing("b")]
  );

  assert.deepEqual(file.conditions, { "when-a": within("from") });
  assert.deepEqual(file.items.map((item) => item.showWhen), ["$when-a", "$when-a"]);
});

test("a drawing's showWhen shares with an item's, named by the first item in the table using either", () => {
  const items: LayerItem[] = [
    { uuid: "a", name: "A" },
    { uuid: "b", name: "B", showWhen: TC },
  ];
  const file = buildLayerFile({ name: "Test", origin: ORIGIN, items }, [drawing("a", TC), drawing("b")]);

  assert.deepEqual(file.conditions, { "when-a": TC });
  assert.equal(file.items[1].showWhen, "$when-a");
  assert.equal(file.features[0].properties?.showWhen, "$when-a");
});

test("the empty condition shared by two items is shared too", () => {
  const file = buildLayerFile(
    { name: "Test", origin: ORIGIN, items: [{ uuid: "a", name: "A", showWhen: [] }, { uuid: "b", name: "B", showWhen: [] }] },
    [drawing("a"), drawing("b")]
  );

  assert.deepEqual(file.conditions, { "when-a": [] });
});

test("a second shared condition whose first user is the same item stays written in full", () => {
  const items: LayerItem[] = [
    { uuid: "a", name: "A", showWhen: TC },
    { uuid: "b", name: "B", showWhen: TC },
  ];
  const file = buildLayerFile({ name: "Test", origin: ORIGIN, items }, [drawing("a", RUNWAY), drawing("a", RUNWAY), drawing("b")]);

  assert.deepEqual(file.conditions, { "when-a": TC });
  assert.deepEqual(file.features.map((feature) => feature.properties?.showWhen ?? null), [RUNWAY, RUNWAY, null]);
});

test("a file with no shared condition has no conditions member", () => {
  const file = buildLayerFile({ name: "Test", origin: ORIGIN, items: [{ uuid: "a", name: "A", showWhen: TC }] }, [drawing("a")]);

  assert.equal("conditions" in file, false);
});

test("two maps of one folder with the same ACTIVE lines share one condition in their layer file, and not across files", async () => {
  const map = (name: string, folder: string) => [`MAP:${name}`, `FOLDER:${folder}`, "ACTIVE:ID:TC:*:*:*", "COLOR:Active_Map_Type_3", "TEXT:N051.00.00.000:W001.00.00.000:X"];
  const run = await runMaps([...map("One", "Test"), ...map("Two", "Test"), ...map("Three", "Other")]);

  assert.deepEqual(run.layers["maps/test.geojson"].conditions, { "when-one-test": TC });
  assert.deepEqual(run.layers["maps/test.geojson"].items?.map((item) => item.showWhen), ["$when-one-test", "$when-one-test"]);
  assert.equal(run.layers["maps/other.geojson"].conditions, undefined);
  assert.deepEqual(run.layers["maps/other.geojson"].items?.[0].showWhen, TC);
});
