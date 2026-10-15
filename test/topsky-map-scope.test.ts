import test from "node:test";
import assert from "node:assert/strict";

import { parseMaps } from "../src/commands/converter/topsky/topsky-maps";
import { runMaps } from "./topsky-map-run";

// GLOBAL, SCREEN-SPECIFIC and their DEFAULT_ forms: TopSky's sharing of a map's state across radar
// screens. The UK file has none, so the lines are small hand-written cases in the guide's syntax.

const DRAWN = ["COLOR:Active_Map_Type_3", "LINE:N051.00.00.000:W001.00.00.000:N051.10.00.000:W001.00.00.000"];

test("the four scope lines write nothing, are counted, and are warned of once per file", async () => {
  const lines = ["DEFAULT_GLOBAL", "MAP:One", "FOLDER:Test", "GLOBAL", ...DRAWN, "DEFAULT_SCREEN-SPECIFIC", "MAP:Two", "FOLDER:Test", "SCREEN-SPECIFIC", ...DRAWN];
  const run = await runMaps(lines);

  assert.deepEqual(run.layers["maps/test.geojson"].items, [
    { uuid: "one-test", name: "One" },
    { uuid: "two-test", name: "Two" },
  ]);
  const scope = run.warnings.filter((warning) => /SCREEN-SPECIFIC/.test(warning));
  assert.equal(scope.length, 1, run.warnings.join("\n"));
  assert.match(scope[0], /4 GLOBAL, SCREEN-SPECIFIC, DEFAULT_GLOBAL or DEFAULT_SCREEN-SPECIFIC lines in this file write nothing: every NeoRadar map item is shown per view/);

  const parsed = parseMaps("TopSkyMaps.txt", lines.join("\r\n"));
  assert.deepEqual(
    { GLOBAL: parsed.lines.GLOBAL, "SCREEN-SPECIFIC": parsed.lines["SCREEN-SPECIFIC"], DEFAULT_GLOBAL: parsed.lines.DEFAULT_GLOBAL, "DEFAULT_SCREEN-SPECIFIC": parsed.lines["DEFAULT_SCREEN-SPECIFIC"] },
    { GLOBAL: 1, "SCREEN-SPECIFIC": 1, DEFAULT_GLOBAL: 1, "DEFAULT_SCREEN-SPECIFIC": 1 }
  );
  assert.deepEqual(parsed.notConverted, {});
});
