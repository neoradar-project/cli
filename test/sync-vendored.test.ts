import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { CatalogEntry, CatalogFile, readClientAircraftRows, serialiseCatalog, syncCatalog } from "../src/dev/sync-vendored";
import { CLI_ROOT } from "./sibling-repos";

const fixture = (...parts: string[]): string => path.join(CLI_ROOT, "test", "fixtures", "sync-vendored", ...parts);

test("an aircraft row is read with its string escapes, its const description and its group's value", () => {
  assert.deepEqual(readClientAircraftRows(fixture("core")), [
    { key: "alpha", title: "Alpha", description: 'Says "hi" and a back\\slash', group: "Position", valueType: "Int" },
    { key: "beta", title: "Beta", description: "Severity of this net: 0 none, 3 alert", group: "FlightPlanRoute", valueType: "Enum" },
  ]);
});

test("a row naming a group no file declares fails, naming the file and the group", () => {
  assert.throws(() => readClientAircraftRows(fixture("bad-group")), /ExpressionCatalog\.GroupMissing is not a Group constant/);
});

test("a row in a form the sync does not read fails instead of being skipped", () => {
  assert.throws(() => readClientAircraftRows(fixture("bad-shape")), /1 aircraft rows by shape but the sync read 0/);
});

const entry = (key: string, group: string, description = key): CatalogEntry => ({ key, title: key, description, group, valueType: "Int" });
const catalogOf = (...items: CatalogEntry[]): CatalogFile => ({ source: { repo: "@client", commit: "old", files: "f", note: "n" }, items });

test("syncing keeps the existing order, puts a new key after the last of its group and drops a removed one", () => {
  const existing = catalogOf(entry("a", "G1"), entry("b", "G2"), entry("c", "G1"), entry("gone", "G2"));
  const result = syncCatalog(existing, [entry("a", "G1"), entry("b", "G2"), entry("c", "G1"), entry("fresh", "G1"), entry("alone", "G3")], "new");
  assert.deepEqual(result.catalog.items.map((item) => item.key), ["a", "b", "c", "fresh", "alone"]);
  assert.deepEqual([result.added, result.removed, result.changed], [["fresh", "alone"], ["gone"], []]);
  assert.equal(result.catalog.source.commit, "new");
});

test("syncing names the keys whose text changed, and a second sync of the result changes nothing", () => {
  const existing = catalogOf(entry("a", "G1"), entry("b", "G1"));
  const rows = [entry("a", "G1"), entry("b", "G1", "reworded")];
  const first = syncCatalog(existing, rows, "new");
  assert.deepEqual(first.changed, ["b"]);
  const second = syncCatalog(first.catalog, rows, "new");
  assert.deepEqual([second.added, second.removed, second.changed], [[], [], []]);
  assert.equal(serialiseCatalog(second.catalog), serialiseCatalog(first.catalog));
});
