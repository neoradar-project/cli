import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// A map's ACTIVE and AND_ACTIVE lines, written as the showWhen of its item row. Every line is
// the UK vAcc's TopSkyMaps.txt as it stands, and each test is named for what it pins.

const DRAWN = ["COLOR:Active_Map_Type_4", "LINE:N051.10.00.000:W000.10.00.000:N051.11.00.000:W000.11.00.000"];

async function showWhenOf(active: string[], options: { timezone?: string; positions?: ReadonlySet<string> } = {}) {
  const run = await runMaps(["MAP:Test", "FOLDER:RMAs", ...active, ...DRAWN], {}, {}, options);
  const items = run.layers["maps/rmas.geojson"]?.items ?? [];
  assert.equal(items.length, 1, run.warnings.join("\n"));
  return { showWhen: items[0].showWhen, warnings: run.warnings };
}

test("a map with no ACTIVE line is manual: its item row has no showWhen", async () => {
  const { showWhen } = await showWhenOf([]);

  assert.equal(showWhen, undefined);
});

test("ACTIVE:1 is the empty condition, which always holds", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:1"]);

  assert.deepEqual(showWhen, []);
});

test("ACTIVE:ID reads my position and the other online positions, a NOT over the not-online ones", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:ID:TC:*:*:TCS,TCSE"]);

  assert.deepEqual(showWhen, ["AND", [["==", "myPosition", "TC"], ["NOT", [["has", "onlinePositions", "TCS"], ["has", "onlinePositions", "TCSE"]]]]]);
});

test("ACTIVE:ID with several of my positions is one in, each named once", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:ID:LFR,LFL,LFF,LFL,LFT:*:*:*"]);

  assert.deepEqual(showWhen, ["in", "myPosition", "LFR LFL LFF LFT"]);
});

test("ACTIVE lines are alternatives, and AND_ACTIVE joins its line to the ACTIVE above it", async () => {
  const { showWhen } = await showWhenOf([
    "ACTIVE:ID:TCSE:*:*:*",
    "AND_ACTIVE:RWY:ARR:EGLL09L:DEP:*",
    "ACTIVE:RWY:ARR:*:DEP:EGGD09",
  ]);

  assert.deepEqual(showWhen, [
    "OR",
    [
      ["AND", [["==", "myPosition", "TCSE"], ["has", "arrivalRunways", "EGLL09L"]]],
      ["has", "departureRunways", "EGGD09"],
    ],
  ]);
});

test("ACTIVE:AREA reads the active areas, its second list under a NOT", async () => {
  assert.deepEqual((await showWhenOf(["ACTIVE:AREA:EGD514"])).showWhen, ["has", "activeAreas", "EGD514"]);
  assert.deepEqual((await showWhenOf(["ACTIVE:AREA:*:EGD514"])).showWhen, ["NOT", [["has", "activeAreas", "EGD514"]]]);
});

test("ACTIVE:AUP reads the AUP areas, and a secondary list only when none of the first is in the notice", async () => {
  assert.deepEqual((await showWhenOf(["ACTIVE:AUP:EGD012"])).showWhen, ["has", "aupAreas", "EGD012"]);
  assert.deepEqual((await showWhenOf(["ACTIVE:AUP:EGD510A:EGD510"])).showWhen, [
    "OR",
    [["has", "aupAreas", "EGD510A"], ["AND", [["NOT", [["has", "aupAreas", "EGD510A"]]], ["has", "aupAreas", "EGD510"]]]],
  ]);
});

test("a schedule is a within in UTC, and a window over midnight is written as it stands", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:0101:0329:1234:1700:0900"]);

  assert.deepEqual(showWhen, ["within", "UTC", { from: "0101", to: "0329", days: "1234", start: "17:00", end: "09:00" }]);
});

test("a daylight-saving triple folds into one local-time window, as the areas fold it", async () => {
  const { showWhen } = await showWhenOf(
    ["ACTIVE:0101:0329:1234567:0700:2000", "ACTIVE:0330:1026:1234567:0600:1900", "ACTIVE:1027:1231:1234567:0700:2000"],
    { timezone: "Europe/London" }
  );

  assert.deepEqual(showWhen, ["within", "Europe/London", { from: "0101", to: "1231", days: "1234567", start: "07:00", end: "20:00" }]);
});

test("ACTIVE:1 beside another ACTIVE line is still always, and says so", async () => {
  const { showWhen, warnings } = await showWhenOf(["ACTIVE:1", "ACTIVE:ID:TC:*:*:*"]);

  assert.deepEqual(showWhen, []);
  assert.ok(warnings.some((warning) => /ACTIVE:1 cannot be used with other ACTIVE lines/.test(warning)), warnings.join("\n"));
});

test("a regular expression in a list drops its arm with a warning, and the other arms stand", async () => {
  const { showWhen, warnings } = await showWhenOf(["ACTIVE:ID:T.*:*:*:*", "ACTIVE:ID:TC:*:*:*"]);

  assert.deepEqual(showWhen, ["==", "myPosition", "TC"]);
  assert.ok(warnings.some((warning) => /entry "T\.\*" is a regular expression/.test(warning)), warnings.join("\n"));
});

test("names joined by | are alternatives: one of mine, or one of them online", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:ID:TC|TCS:*:LLN|LLS:*"]);

  assert.deepEqual(showWhen, ["AND", [["in", "myPosition", "TC TCS"], ["OR", [["has", "onlinePositions", "LLN"], ["has", "onlinePositions", "LLS"]]]]]);
});

test("a map whose every ACTIVE line is unread never shows, and its lines are what the client reports", async () => {
  const { showWhen, warnings } = await showWhenOf(["ACTIVE:NOTAM:EGTT:EGD012 ACTIVE"]);

  assert.deepEqual(showWhen, ["unread", "ACTIVE:NOTAM:EGTT:EGD012 ACTIVE"]);
  assert.ok(warnings.some((warning) => /ACTIVE:NOTAM has no source the client reads/.test(warning)), warnings.join("\n"));
});

test("an ACTIVE:ID position the sector file does not define is warned of, and written", async () => {
  const { showWhen, warnings } = await showWhenOf(["ACTIVE:ID:TC:*:*:CFL,TCS"], { positions: new Set(["TC", "TCS"]) });

  assert.deepEqual(showWhen, ["AND", [["==", "myPosition", "TC"], ["NOT", [["has", "onlinePositions", "CFL"], ["has", "onlinePositions", "TCS"]]]]]);
  assert.ok(warnings.some((warning) => /names position CFL, which the sector file's \[POSITIONS\] does not define/.test(warning)), warnings.join("\n"));
});

test("AND_ACTIVE before any ACTIVE line of its map is not read, and says so", async () => {
  const { showWhen, warnings } = await showWhenOf(["AND_ACTIVE:RWY:ARR:EGLL09L:DEP:*"]);

  assert.equal(showWhen, undefined);
  assert.ok(warnings.some((warning) => /AND_ACTIVE comes before any ACTIVE line/.test(warning)), warnings.join("\n"));
});

// ACTIVE:CALLSIGN is zero-use in the UK; the lines follow the guide's ABCD_TWR example.
test("ACTIVE:CALLSIGN reads myCallsignEntry and the online callsigns, each run of underscores one", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:CALLSIGN:ABCD__TWR:*:ABCD_APP:ABCD___GND"]);

  assert.deepEqual(showWhen, [
    "AND",
    [["==", "myCallsignEntry", "ABCD_TWR"], ["has", "onlineCallsigns", "ABCD_APP"], ["NOT", [["has", "onlineCallsigns", "ABCD_GND"]]]],
  ]);
});

test("ACTIVE:CALLSIGN names spelled apart only by underscores are one entry", async () => {
  const { showWhen } = await showWhenOf(["ACTIVE:CALLSIGN:ABCD_TWR,ABCD__TWR,ABCD_GND:*:*:*"]);

  assert.deepEqual(showWhen, ["in", "myCallsignEntry", "ABCD_TWR ABCD_GND"]);
});
