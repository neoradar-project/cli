import test from "node:test";
import assert from "node:assert/strict";

import { rankActionCandidates, rankItemCandidates, semanticTags, similarity } from "../src/commands/es-tags/rank";

const firstItems = (name: string, count = 1): string[] => rankItemCandidates(semanticTags(name), []).slice(0, count).map((candidate) => candidate.label);
const firstActions = (name: string, count = 1): string[] => rankActionCandidates(semanticTags(name), []).slice(0, count).map((candidate) => candidate.label);

test("a name's tags say what it shows, not what its letters are", () => {
  assert.deepEqual(semanticTags("XFL (Exit Flight Level)"), ["exit", "level"]);
  assert.deepEqual(semanticTags("PEL (Planned Entry Level) (unselected track)"), ["entry", "level"]);
  assert.deepEqual(semanticTags("CFL (Cleared Flight Level)"), ["cleared", "level"]);
  assert.deepEqual(semanticTags("AHDG (Assigned heading)"), ["assigned", "heading"]);
  assert.deepEqual(semanticTags("sectorExitLevel"), ["exit", "level", "sector"]);
  assert.deepEqual(semanticTags("Invoke SEP tool"), ["separation"]);
  assert.deepEqual(semanticTags("Toggle the weather radar"), []);
});

test("the closest catalog keys for TopSky's level items are the coordination levels, best first", () => {
  assert.deepEqual(firstItems("XFL (Exit Flight Level)"), ["sectorExitLevel"]);
  assert.deepEqual(firstItems("PEL (Planned Entry Level) (unselected track)"), ["sectorEntryLevel"]);
  assert.deepEqual(firstItems("CFL (Cleared Flight Level)", 3), ["clearedFlightLevel", "computedCFL", "temporaryAltitude"]);
});

test("speed, heading, squawk and sector items rank the matching catalog key first", () => {
  assert.deepEqual(firstItems("ASP (Assigned speed)"), ["assignedSpeed"]);
  assert.deepEqual(firstItems("GS (Ground speed)"), ["groundSpeed"]);
  assert.deepEqual(firstItems("AHDG (Assigned heading)"), ["assignedHeading"]);
  assert.deepEqual(firstItems("Assigned squawk"), ["assignedSquawk"]);
  assert.deepEqual(firstItems("Squawk"), ["squawk"]);
  assert.deepEqual(firstItems("SI (Sector Indicator)"), ["sectorIndicator"]);
  assert.deepEqual(firstItems("COPX (Exit point)", 2), ["firExitPoint", "sectorExitPoint"]);
});

test("functions rank the click actions that do the same thing", () => {
  assert.deepEqual(firstActions("Open CFL menu", 2), ["cfl", "triggerCFL"]);
  assert.deepEqual(firstActions("Open AHDG menu"), ["hdg"]);
  assert.deepEqual(firstActions("Open Waypoint menu"), ["directMenu"]);
  assert.deepEqual(firstActions("Invoke SEP tool"), ["invokeRadarSeparation"]);
  assert.deepEqual(firstActions("Toggle the weather radar"), []);
});

test("the table's near matches come first, in its order, and are not repeated by the ranking", () => {
  const near = [
    { render: [{ itemName: "computedCFL", format: "altitude" }], differs: "blank within 80 ft" },
    { render: [{ itemName: "clearedFlightLevel" }], differs: "always shown" },
  ];
  const ranked = rankItemCandidates(semanticTags("CFL (Cleared Flight Level)"), near);
  assert.deepEqual(ranked.map((candidate) => candidate.label), ['computedCFL (format "altitude")', "clearedFlightLevel", "temporaryAltitude", "temporaryAltitudeIfDifferent", "defaultSidLevel"]);
  assert.equal(ranked[0].differs, "blank within 80 ft");
});

test("only a shared tag that says what is shown counts; a shared generic one alone scores nothing", () => {
  assert.equal(similarity(["level"], ["level"]), 0);
  assert.equal(similarity(["menu"], ["menu", "speed"]), 0);
  assert.ok(similarity(["exit", "level"], ["exit", "level"]) > similarity(["exit", "level"], ["exit", "point"]));
});

test("at most five candidates are offered, unless the table names more", () => {
  assert.equal(rankItemCandidates(semanticTags("Squawk"), []).length, 5);
});
