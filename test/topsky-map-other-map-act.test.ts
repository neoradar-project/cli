import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// OTHER_MAP_ACT:=|!:Folder[\Map]: = includes the other maps, ! shows them while this one is not.
// The UK file has none, so the lines are small hand-written cases in the guide's syntax.

const DRAWN = ["COLOR:Active_Map_Type_3", "LINE:N051.00.00.000:W001.00.00.000:N051.10.00.000:W001.00.00.000"];
const map = (name: string, folder: string, ...lines: string[]) => [`MAP:${name}`, `FOLDER:${folder}`, ...lines, ...DRAWN];

test("= includes the other map, which is then drawn whenever this one is", async () => {
  const run = await runMaps([...map("Main", "Test", "OTHER_MAP_ACT:=:Extras\\Labels"), ...map("Labels", "Extras")]);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [{ uuid: "main-test", name: "Main", includes: ["labels-extras"] }]);
  assert.deepEqual(run.layers["maps/extras.geojson"].items, [{ uuid: "labels-extras", name: "Labels" }]);
  assert.deepEqual(run.warnings, []);
});

test("= on a folder includes every map of it, this one left out", async () => {
  const run = await runMaps([...map("Main", "Test", "ACTIVE:1", "OTHER_MAP_ACT:=:Test"), ...map("One", "Test"), ...map("Two", "Test")]);

  assert.deepEqual(run.layers["maps/test.geojson"].items![0], { uuid: "main-test", name: "Main", showWhen: [], includes: ["one-test", "two-test"] });
});

test("= on a map with an ACTIVE line still includes it, and warns that the guide does not allow one", async () => {
  const run = await runMaps([...map("Main", "Test", "OTHER_MAP_ACT:=:Test\\Other"), ...map("Other", "Test", "ACTIVE:1")]);

  assert.deepEqual(run.layers["maps/test.geojson"].items![0].includes, ["other-test"]);
  assert.ok(run.warnings.some((warning) => /names map "Other", which has an ACTIVE line as the guide does not allow/.test(warning)), run.warnings.join("\n"));
});

test("! on an automatic map shows a later manual map while this one is not shown", async () => {
  const run = await runMaps([...map("Day", "Test", "ACTIVE:ID:TC:*:*:*", "OTHER_MAP_ACT:!:Test\\Night"), ...map("Night", "Test")]);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [
    { uuid: "day-test", name: "Day", showWhen: ["==", "myPosition", "TC"] },
    { uuid: "night-test", name: "Night", showWhen: ["NOT", [["has", "shownItems", "day-test"]]] },
  ]);
  assert.deepEqual(run.warnings, []);
});

test("! is not carried from a manual map, to a map with an ACTIVE line, or to a map judged before it", async () => {
  const manual = await runMaps([...map("Day", "Test", "OTHER_MAP_ACT:!:Test\\Night"), ...map("Night", "Test")]);
  assert.equal(manual.layers["maps/test.geojson"].items![1].showWhen, undefined);
  assert.ok(manual.warnings.some((warning) => /OTHER_MAP_ACT:! on "Day" is not carried to "Night": "Day" has no ACTIVE line/.test(warning)), manual.warnings.join("\n"));

  const automatic = await runMaps([...map("Day", "Test", "ACTIVE:1", "OTHER_MAP_ACT:!:Test\\Night"), ...map("Night", "Test", "ACTIVE:ID:TC:*:*:*")]);
  assert.deepEqual(automatic.layers["maps/test.geojson"].items![1].showWhen, ["==", "myPosition", "TC"]);
  assert.ok(automatic.warnings.some((warning) => /not carried to "Night": "Night" has an ACTIVE line/.test(warning)), automatic.warnings.join("\n"));

  const before = await runMaps([...map("Night", "Test"), ...map("Day", "Test", "ACTIVE:1", "OTHER_MAP_ACT:!:Test\\Night")]);
  assert.equal(before.layers["maps/test.geojson"].items![0].showWhen, undefined);
  assert.ok(before.warnings.some((warning) => /not carried to "Night": "Night" is judged before it/.test(warning)), before.warnings.join("\n"));
});

test("! across layers is judged by the manifest's order, then the unlisted layers by file name", async () => {
  const lines = [...map("Day", "Zulu", "ACTIVE:1", "OTHER_MAP_ACT:!:Alpha\\Night"), ...map("Night", "Alpha")];

  const listed = await runMaps(lines, {}, {}, { manifestSources: ["maps/zulu", "maps/alpha"] });
  assert.deepEqual(listed.layers["maps/alpha.geojson"].items![0].showWhen, ["NOT", [["has", "shownItems", "day-zulu"]]]);

  const unlisted = await runMaps(lines, {}, {}, { manifestSources: [] });
  assert.equal(unlisted.layers["maps/alpha.geojson"].items![0].showWhen, undefined);
  assert.ok(unlisted.warnings.some((warning) => /"Night" is judged before it/.test(warning)), unlisted.warnings.join("\n"));

  const unknown = await runMaps(lines);
  assert.equal(unknown.layers["maps/alpha.geojson"].items![0].showWhen, undefined);
  assert.ok(unknown.warnings.some((warning) => /in different layers and the package has no manifest.json/.test(warning)), unknown.warnings.join("\n"));
});

test("a second ! on one map is not carried, and says which map it already follows", async () => {
  const run = await runMaps([
    ...map("Day", "Test", "ACTIVE:1", "OTHER_MAP_ACT:!:Test\\Night"),
    ...map("Dusk", "Test", "ACTIVE:1", "OTHER_MAP_ACT:!:Test\\Night"),
    ...map("Night", "Test"),
  ]);

  assert.deepEqual(run.layers["maps/test.geojson"].items![2].showWhen, ["NOT", [["has", "shownItems", "day-test"]]]);
  assert.ok(run.warnings.some((warning) => /"Dusk" is not carried to "Night": it already shows while "Day" is not/.test(warning)), run.warnings.join("\n"));
});

test("a target nothing matches, this map itself, or no = or ! is warned of and activates nothing", async () => {
  const run = await runMaps([
    ...map("Main", "Test", "OTHER_MAP_ACT:=:Nowhere\\Map", "OTHER_MAP_ACT:=:Test\\Main", "OTHER_MAP_ACT:?:Test\\Main"),
  ]);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [{ uuid: "main-test", name: "Main" }]);
  assert.ok(run.warnings.some((warning) => /names "Nowhere\\Map", which is no map or folder of the maps files/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /names "Test\\Main", which is this map itself/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /OTHER_MAP_ACT needs = or !/.test(warning)), run.warnings.join("\n"));
});
