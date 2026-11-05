import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv";

import {
  ACTION_TAGS,
  CATALOG,
  EUROSCOPE,
  LABEL_CLICK_ACTIONS,
  LABELS_SCHEMA,
  MAPPING_FUNCTION_KEYS,
  MAPPING_ITEM_KEYS,
  PLUGIN_TABLES,
  findTable,
  functionEntry,
  functionMapping,
  isCatalogKey,
  itemEntry,
  itemMapping,
} from "../src/commands/es-tags/tables";
import { siblingFile } from "./sibling-repos";

const counts: [string, number, number][] = [
  [EUROSCOPE, 109, 46],
  ["TopSky plugin", 590, 129],
  ["UK Controller Plugin", 33, 24],
  ["CCDS-R Plugin", 2, 0],
];

for (const [plugin, items, functions] of counts) {
  test(`the ${plugin} table holds ${items} items and ${functions} functions, each id once and named`, () => {
    const table = findTable(plugin);
    assert.ok(table, plugin);
    assert.equal(table.items.length, items);
    assert.equal(table.functions.length, functions);
    for (const list of [table.items, table.functions]) {
      assert.equal(new Set(list.map((entry) => entry.id)).size, list.length);
      for (const entry of list) assert.ok(entry.name.trim().length > 0, `${plugin} ${entry.id}`);
    }
    assert.ok(Object.keys(table.source).length > 0, `${plugin} names its source`);
  });
}

test("the TopSky table is the 2.5.0.0 DLL the four UK profiles share", () => {
  const source = findTable("TopSky plugin")!.source;
  assert.equal(source.version, "2.5.0.0");
  assert.equal(source.sha256, "73460779923b6a77a088ece6419e03b78db8b10eefda74f5af9584ef20e0ed7b");
});

test("the UK Controller Plugin ids are pinned to a source commit", () => {
  assert.equal(findTable("UK Controller Plugin")!.source.commit, "94093836c6d3cff6c2bae14aaec96af2526cfdc9");
});

// Spot rows: a renumbering in a regenerated table moves one of these.
const pinnedItems: [string, number, string][] = [
  [EUROSCOPE, 0, "Next line"],
  [EUROSCOPE, 20, "Temporary altitude"],
  [EUROSCOPE, 29, "Sector entry/exit altitude"],
  [EUROSCOPE, 33, "Next line if not empty"],
  [EUROSCOPE, 52, "Sector exit level"],
  [EUROSCOPE, 108, "Target takeoff time"],
  ["TopSky plugin", 22, "CALLSIGN"],
  ["TopSky plugin", 43, "CFL (Cleared Flight Level)"],
  ["TopSky plugin", 50, "CFL/PEL (Cleared Flight Level/Planned Entry Level) (unselected track)"],
  ["TopSky plugin", 53, "XFL (Exit Flight Level)"],
  ["TopSky plugin", 64, "PEL (Planned Entry Level) (unselected track)"],
  ["TopSky plugin", 66, "SI (Sector Indicator)"],
  ["TopSky plugin", 72, "Dummy item - Not detailed tag"],
  ["TopSky plugin", 78, "Dummy item - Detailed tag"],
  ["TopSky plugin", 246, "CFL (Cleared Flight Level) (2+) (unselected track)"],
  ["UK Controller Plugin", 101, "Intention Code"],
  ["UK Controller Plugin", 111, "Enroute Release Point or Blank"],
  ["CCDS-R Plugin", 1, "CCDS-R Callsign/Squawk"],
];
const pinnedFunctions: [string, number, string][] = [
  [EUROSCOPE, 8, "Open handoff popup menu"],
  [EUROSCOPE, 26, "Open COPN/COPX altitude coordination list"],
  [EUROSCOPE, 29, "Edit scratch pad string"],
  ["TopSky plugin", 12, "Open CFL menu"],
  ["TopSky plugin", 153, "Acknowledge AIW alert"],
  ["UK Controller Plugin", 9022, "Open Squawk Assignment Menu"],
];

test("pinned ids name the items and functions they always have", () => {
  for (const [plugin, id, name] of pinnedItems) assert.equal(itemEntry(plugin, id)?.name, name, `${plugin} item ${id}`);
  for (const [plugin, id, name] of pinnedFunctions) assert.equal(functionEntry(plugin, id)?.name, name, `${plugin} function ${id}`);
});

test("every EuroScope item and function says what it shows or does", () => {
  const table = findTable(EUROSCOPE)!;
  for (const entry of table.items) assert.ok(entry.shows, `item ${entry.id}`);
  for (const entry of table.functions) assert.ok(entry.does, `function ${entry.id}`);
});

test("every mapping row names an id its plugin table holds", () => {
  for (const key of MAPPING_ITEM_KEYS()) {
    const [plugin, id] = key.split("|");
    assert.ok(itemEntry(plugin, Number(id)), `item ${key}`);
  }
  for (const key of MAPPING_FUNCTION_KEYS()) {
    const [plugin, id] = key.split("|");
    assert.ok(functionEntry(plugin, Number(id)), `function ${key}`);
  }
});

const ajv = new Ajv({ allErrors: true, strict: false });
const validateLabels = ajv.compile(LABELS_SCHEMA);

test("every item render names catalog keys only and validates as a labels.json tag item", () => {
  for (const key of MAPPING_ITEM_KEYS()) {
    const [plugin, id] = key.split("|");
    const row = itemMapping(plugin, Number(id));
    const renders = row.kind === "exact" ? [row.render] : row.kind === "near" ? row.candidates.map((c) => c.render) : [];
    for (const render of renders) {
      for (const item of render) assert.ok(item.itemName === "text" || isCatalogKey(item.itemName), `${key}: ${item.itemName}`);
      const document = { ground: { labels: [] }, airborne: { labels: [{ rows: [render] }] } };
      assert.ok(validateLabels(document), `${key}: ${JSON.stringify(validateLabels.errors)}`);
    }
  }
});

test("every function row names a click action a radar label takes", () => {
  for (const key of MAPPING_FUNCTION_KEYS()) {
    const [plugin, id] = key.split("|");
    const row = functionMapping(plugin, Number(id));
    const actions = row.kind === "exact" ? [row.action] : row.kind === "near" ? row.candidates.map((c) => c.action) : [];
    for (const action of actions) assert.ok(LABEL_CLICK_ACTIONS.includes(action), `${key}: ${action}`);
  }
});

test("the click actions carry semantic tags, one row each, and only the actions a label takes", () => {
  assert.deepEqual(Object.keys(ACTION_TAGS).sort(), [...LABEL_CLICK_ACTIONS].sort());
});

test("the level items are the ones the client's coordination resolver answers", () => {
  const firstItemName = (plugin: string, id: number): string => {
    const row = itemMapping(plugin, id);
    assert.equal(row.kind, "exact");
    return (row as { render: { itemName: string }[] }).render[0].itemName;
  };
  assert.equal(firstItemName(EUROSCOPE, 52), "sectorExitLevel");
  assert.equal(firstItemName(EUROSCOPE, 29), "sectorEntryExitLevel");
  assert.equal(firstItemName(EUROSCOPE, 20), "temporaryAltitude");
});

test("EuroScope item 32 is written without a question, as the catalog key that hides the temporary altitude while it equals the entry/exit level", () => {
  const row = itemMapping(EUROSCOPE, 32);
  assert.equal(row.kind, "exact");
  assert.deepEqual((row as { render: unknown[] }).render, [{ itemName: "temporaryAltitudeIfDifferent", format: "altitude" }]);
  assert.ok(CATALOG.some((entry) => entry.key === "temporaryAltitudeIfDifferent"));
});

test("TopSky's CFL, PEL, XFL and CFL/PEL items are asked, never mapped as equal", () => {
  for (const id of [43, 246, 64, 50, 53, 52]) assert.notEqual(itemMapping("TopSky plugin", id).kind, "exact", `TopSky ${id}`);
});

test("the vendored catalog is the 239 aircraft keys", () => {
  assert.equal(CATALOG.length, 239);
  assert.equal(new Set(CATALOG.map((entry) => entry.key)).size, 239);
});

const clientCore = siblingFile("client", "src", "NeoRadar.Core");

test("the vendored catalog is the client's aircraft keys", { skip: !clientCore }, () => {
  const keys: string[] = [];
  const row = /new\(\s*"([A-Za-z0-9_]+)",\s*"(?:[^"\\]|\\.)*",\s*(?:"(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_.]*)\s*,\s*DataType\.Aircraft\s*,/g;
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith("Expressions.cs")) for (const match of fs.readFileSync(full, "utf-8").matchAll(row)) keys.push(match[1]);
    }
  };
  walk(clientCore);
  assert.deepEqual([...CATALOG.map((entry) => entry.key)].sort(), keys.sort());
});

const schemasCopy = siblingFile("schemas", "systems", "labels.schema.json");

test("the labels schema the converter validates against is @schemas' file", { skip: !schemasCopy }, () => {
  assert.deepEqual(LABELS_SCHEMA, JSON.parse(fs.readFileSync(schemasCopy, "utf-8")));
});

test("the four plugin tables are the ones the converter knows", () => {
  assert.deepEqual(PLUGIN_TABLES.map((table) => table.plugin), [EUROSCOPE, "TopSky plugin", "UK Controller Plugin", "CCDS-R Plugin"]);
});
