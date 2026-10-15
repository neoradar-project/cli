import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// HIDDEN as an item that Map Edit does not list. The UK file has none, so the lines are small
// hand-written cases in the guide's syntax.

const DRAWN = ["COLOR:Active_Map_Type_3", "LINE:N051.00.00.000:W001.00.00.000:N051.10.00.000:W001.00.00.000"];

test("a HIDDEN map is an item with listed false, automatic by its ACTIVE line", async () => {
  const run = await runMaps(["MAP:Hidden", "FOLDER:Test", "HIDDEN", "ACTIVE:ID:TC:*:*:*", ...DRAWN, "MAP:Shown", "FOLDER:Test", ...DRAWN]);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [
    { uuid: "hidden-test", name: "Hidden", showWhen: ["==", "myPosition", "TC"], listed: false },
    { uuid: "shown-test", name: "Shown" },
  ]);
  assert.ok(!run.warnings.some((warning) => /HIDDEN/.test(warning)), run.warnings.join("\n"));
});

test("a HIDDEN map with no ACTIVE line is warned of, as the guide requires one, and still written", async () => {
  const run = await runMaps(["MAP:Hidden", "FOLDER:Test", "HIDDEN", ...DRAWN]);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [{ uuid: "hidden-test", name: "Hidden", listed: false }]);
  assert.ok(run.warnings.some((warning) => /map "Hidden" is HIDDEN with no ACTIVE line, which TopSky requires/.test(warning)), run.warnings.join("\n"));
});

test("HIDDEN before any MAP line hides nothing, and says so", async () => {
  const run = await runMaps(["HIDDEN", "MAP:Shown", "FOLDER:Test", ...DRAWN]);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [{ uuid: "shown-test", name: "Shown" }]);
  assert.ok(run.warnings.some((warning) => /HIDDEN comes before any MAP line/.test(warning)), run.warnings.join("\n"));
});
