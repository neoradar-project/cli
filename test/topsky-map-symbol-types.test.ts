import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// A SYMBOL line naming one of TopSky's own symbol types rather than a SYMBOLDEF, drawn from the
// package's TopSkySymbols.txt. The UK has no such file and names no type, so the lines are small
// hand-written cases from the guide's own example, SYMBOL:MARKER drawn as ELLIPSE:0:0:2.

const COLOURS = ["COLORDEF:Grey:140:140:140"];
const AT = "N051.40.00.000:W001.30.00.000";

test("a SYMBOL naming a TopSky type takes its drawing from TopSkySymbols.txt, whatever its case", async () => {
  const run = await runMaps([...COLOURS, "MAP:Fixes", "FOLDER:Fixes", "COLOR:Grey", `SYMBOL:Fix:${AT}`, `SYMBOL:MARKER:${AT}`], {
    "TopSkySymbols.txt": ["// distance marker", "SYMBOL:MARKER", "ELLIPSE:0:0:2", "SYMBOL:FIX", "MOVETO:-3:0", "LINETO:4:0", "FILLRECT:-1:-1:1:1"],
  });

  const layer = run.layers["maps/fixes.geojson"];
  assert.deepEqual(layer.features.map((feature) => feature.properties?.symbol), ["FIX", "MARKER"]);
  assert.deepEqual(layer.symbols?.FIX, {
    elements: [{ line: [[-3, 0], [3, 0]] }, { rect: { center: [0, 0], size: [2, 2] }, fill: true }],
  });
  const ellipse = layer.symbols?.MARKER.elements[0] as { polygon: [number, number][]; fill: boolean };
  assert.equal(ellipse.fill, true);
  assert.deepEqual(ellipse.polygon[0], [2, 0]);
  assert.ok(ellipse.polygon.every(([x, y]) => Math.abs(Math.hypot(x, y) - 2) < 0.01), "a full circle of radius 2");
});

test("a SYMBOLDEF of the same name wins over the TopSky type", async () => {
  const run = await runMaps(["SYMBOLDEF:Fix", "MOVETO:0:-2", "LINETO:0:3", ...COLOURS, "MAP:Fixes", "FOLDER:Fixes", "COLOR:Grey", `SYMBOL:FIX:${AT}`], {
    "TopSkySymbols.txt": ["SYMBOL:FIX", "ELLIPSE:0:0:2"],
  });

  assert.equal(run.layers["maps/fixes.geojson"].features[0].properties?.symbol, "Fix");
  assert.deepEqual(run.layers["maps/fixes.geojson"].symbols, { Fix: { elements: [{ line: [[0, -2], [0, 2]] }] } });
});

test("a TopSky type no TopSkySymbols.txt draws keeps its name and says the guide gives no default drawing", async () => {
  const run = await runMaps([...COLOURS, "MAP:Fixes", "FOLDER:Fixes", "COLOR:Grey", `SYMBOL:VOR:${AT}`]);

  assert.equal(run.layers["maps/fixes.geojson"].features[0].properties?.symbol, "VOR");
  assert.equal(run.layers["maps/fixes.geojson"].symbols, undefined);
  assert.ok(
    run.warnings.some((warning) => /symbol "VOR" is a TopSky symbol type, which the package's TopSkySymbols.txt does not draw and whose default drawing the guide does not give/.test(warning)),
    run.warnings.join("\n")
  );
});

test("TopSkySymbols.txt warns of a type TopSky does not have and a line it does not take", async () => {
  const run = await runMaps([...COLOURS, "MAP:Fixes", "FOLDER:Fixes", "COLOR:Grey", `SYMBOL:Fix:${AT}`], {
    "TopSkySymbols.txt": ["SYMBOL:STAR", "LINETO:1:1", "SYMBOL:FIX", "LINE:1:1:2:2", "FILLRECT:1:1:0:0", "ELLIPSE:0:0"],
  });

  for (const pattern of [
    /"STAR" is not one of TopSky's symbol types/,
    /LINETO is outside a SYMBOL definition/,
    /"LINE" is not a TopSkySymbols.txt keyword/,
    /FILLRECT needs its right edge right of its left/,
    /ELLIPSE needs X:Y:Radius or X:Y:RadiusX:RadiusY/,
  ]) {
    assert.ok(run.warnings.some((warning) => pattern.test(warning)), `${pattern}\n${run.warnings.join("\n")}`);
  }
});
