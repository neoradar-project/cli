import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// FILTER_ID and FILTER_CALLSIGN as the showWhen of every drawing after them. Neither is used in
// the UK file, so the lines are small hand-written cases in the guide's syntax.

const TEST_MAP = ["MAP:Test", "FOLDER:Test", "COLOR:Active_Map_Type_3"];
const LINE_A = "LINE:N051.00.00.000:W001.00.00.000:N051.10.00.000:W001.00.00.000";
const LINE_B = "LINE:N051.10.00.000:W001.00.00.000:N051.20.00.000:W001.00.00.000";
const TEXT = "TEXT:N051.05.00.000:W001.05.00.000:LABEL";

async function drawnIn(lines: string[], options: { positions?: ReadonlySet<string> } = {}) {
  const run = await runMaps(lines, {}, {}, options);
  const layer = run.layers["maps/test.geojson"];
  assert.ok(layer, run.warnings.join("\n"));
  return {
    conditions: layer.conditions,
    showWhen: layer.features.map((feature) => feature.properties?.showWhen ?? null),
    geometry: layer.features.map((feature) => feature.geometry.type),
    item: layer.items?.[0],
    warnings: run.warnings,
  };
}

test("FILTER_ID is the showWhen of every drawing after it, read as ACTIVE:ID is", async () => {
  const { showWhen, item, conditions } = await drawnIn([...TEST_MAP, "FILTER_ID:TC,TCS:*:*:TCSE", LINE_A, TEXT]);

  // Two drawings under one filter share it through the header's conditions.
  assert.deepEqual(conditions, { "when-test-test": ["AND", [["in", "myPosition", "TC TCS"], ["NOT", [["has", "onlinePositions", "TCSE"]]]]] });
  assert.deepEqual(showWhen, ["$when-test-test", "$when-test-test"]);
  assert.equal(item?.showWhen, undefined, "a filter shows no item by itself");
});

test("FILTER_CALLSIGN reads myCallsignEntry and the online callsigns, each run of underscores one", async () => {
  const { showWhen } = await drawnIn([...TEST_MAP, "FILTER_CALLSIGN:ABCD__TWR:*:*:*", TEXT]);

  assert.deepEqual(showWhen, [["==", "myCallsignEntry", "ABCD_TWR"]]);
});

test("an ID and a callsign filter both active are the drawing's AND", async () => {
  const { showWhen } = await drawnIn([...TEST_MAP, "FILTER_ID:TC:*:*:*", "FILTER_CALLSIGN:*:*:ABCD_APP:*", TEXT]);

  assert.deepEqual(showWhen, [["AND", [["==", "myPosition", "TC"], ["has", "onlineCallsigns", "ABCD_APP"]]]]);
});

test("a filter replaces only its own kind, and its _OFF line clears only that kind", async () => {
  const { showWhen } = await drawnIn([
    ...TEST_MAP,
    "FILTER_ID:TC:*:*:*",
    "FILTER_CALLSIGN:ABCD_TWR:*:*:*",
    "FILTER_ID:TCS:*:*:*",
    TEXT,
    "FILTER_ID_OFF",
    TEXT,
    "FILTER_ID:TC:*:*:*",
    "FILTER_CALLSIGN_OFF",
    TEXT,
  ]);

  assert.deepEqual(showWhen, [
    ["AND", [["==", "myPosition", "TCS"], ["==", "myCallsignEntry", "ABCD_TWR"]]],
    ["==", "myCallsignEntry", "ABCD_TWR"],
    ["==", "myPosition", "TC"],
  ]);
});

test("FILTERS_OFF clears the ID and callsign filters with the ASR one", async () => {
  const run = await runMaps([...TEST_MAP, "FILTER_ASR:Ticks", "FILTER_ID:TC:*:*:*", "FILTER_CALLSIGN:ABCD_TWR:*:*:*", TEXT, "FILTERS_OFF", TEXT]);

  const after = run.layers["maps/test.geojson"].features[1].properties;
  assert.equal(after?.showWhen, undefined);
  assert.equal(after?.tags, undefined);
});

test("lines joined under one filter state stay one drawing, and a filter change starts the next", async () => {
  const { showWhen, geometry } = await drawnIn([...TEST_MAP, LINE_A, LINE_B, "FILTER_ID:TC:*:*:*", LINE_A, LINE_B]);

  assert.deepEqual(geometry, ["MultiLineString", "MultiLineString"]);
  assert.deepEqual(showWhen, [null, ["==", "myPosition", "TC"]]);
});

test("a filter of four * lists writes no showWhen", async () => {
  const { showWhen } = await drawnIn([...TEST_MAP, "FILTER_ID:*:*:*:*", TEXT]);

  assert.deepEqual(showWhen, [null]);
});

test("a map starts with no ID or callsign filter, whatever the map before it set", async () => {
  const run = await runMaps([...TEST_MAP, "FILTER_ID:TC:*:*:*", TEXT, "MAP:Next", "FOLDER:Test", "COLOR:Active_Map_Type_3", TEXT]);

  assert.deepEqual(run.layers["maps/test.geojson"].features.map((feature) => feature.properties?.showWhen ?? null), [["==", "myPosition", "TC"], null]);
});

test("a filter list that is a regular expression is warned of, and what follows it never draws", async () => {
  const { showWhen, warnings } = await drawnIn([...TEST_MAP, "FILTER_ID:T.*:*:*:*", TEXT]);

  assert.deepEqual(showWhen, [["unread", "FILTER_ID:T.*:*:*:*"]]);
  assert.ok(warnings.some((warning) => /FILTER_ID entry "T\.\*" is a regular expression.*what follows it in the map is never drawn/.test(warning)), warnings.join("\n"));
});

test("a FILTER_ID position the sector file does not define is warned of, and written", async () => {
  const { showWhen, warnings } = await drawnIn([...TEST_MAP, "FILTER_ID:TC:*:CFL:*", TEXT], { positions: new Set(["TC"]) });

  assert.deepEqual(showWhen, [["AND", [["==", "myPosition", "TC"], ["has", "onlinePositions", "CFL"]]]]);
  assert.ok(warnings.some((warning) => /names position CFL/.test(warning)), warnings.join("\n"));
});
