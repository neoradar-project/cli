import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// SYMBOLDEF and SYMBOL, pinned on lines of the UK vAcc's TopSkyMaps.txt.

// TopSkyMaps.txt, before the first map.
const SYMBOLDEFS = [
  "SYMBOLDEF:Fix",
  "MOVETO:0:-2",
  "LINETO:0:3",
  "MOVETO:-2:0",
  "LINETO:3:0",
  "",
  "SYMBOLDEF:TRIVRP",
  "MOVETO:-4:3",
  "LINETO:0:-4",
  "LINETO:4:3",
  "LINETO:-4:3",
  "",
  "SYMBOLDEF:VRP",
  "MOVETO:0:-2",
  "LINETO:0:3",
  "MOVETO:-2:0",
  "LINETO:3:0",
  "ARC:0:0:4:0:360",
];
const COLOURS = ["COLORDEF:Grey:140:140:140"];

test("each UK SYMBOLDEF is a shape, LINETO's last pixel left out as GDI draws it", async () => {
  const run = await runMaps([...SYMBOLDEFS, ...COLOURS, "MAP:VRPs", "FOLDER:VRPs", "COLOR:Grey", "SYMBOL:VRP:N051.43.30.000:W001.32.48.000", "SYMBOL:TRIVRP:N051.48.24.000:W001.38.12.000", "SYMBOL:Fix:N051.40.00.000:W001.30.00.000"]);

  assert.deepEqual(run.layers["maps/vrps.geojson"].symbols, {
    VRP: { elements: [{ line: [[0, -2], [0, 2]] }, { line: [[-2, 0], [2, 0]] }, { circle: { center: [0, 0], radius: 4 } }] },
    TRIVRP: { elements: [{ polygon: [[-4, 3], [0, -4], [4, 3]] }] },
    Fix: { elements: [{ line: [[0, -2], [0, 2]] }, { line: [[-2, 0], [2, 0]] }] },
  });
});

test("a SYMBOL line is a point naming its symbol, in the map's colour, with its label and offset", async () => {
  // TopSkyMaps.txt: an EGLD-EGLL-EGTR VRPs line and the four-field TRIVRP line.
  const run = await runMaps([
    ...SYMBOLDEFS,
    ...COLOURS,
    "MAP:EGLL VRPs",
    "FOLDER:VRPs",
    "COLOR:Grey",
    "SYMBOL:VRP:N051.24.33.000:W000.43.06.000:Caesars Camp:0:-10",
    "SYMBOL:VRP:N051.43.30.000:W001.32.48.000",
    "SYMBOL:TRIVRP:N050.43.05.280:W003.30.19.520:H Royal Devon & Exeter",
  ]);

  const [labelled, bare, noOffsets] = run.layers["maps/vrps.geojson"].features.map((feature) => feature.properties);
  assert.deepEqual(labelled, {
    type: "VRPs",
    uuid: "egll-vrps-vrps",
    symbol: "VRP",
    lineStyle: { color: [140, 140, 140] },
    text: "Caesars Camp",
    textStyle: { color: [140, 140, 140], offset: [0, -10] },
  });
  assert.deepEqual(bare, { type: "VRPs", uuid: "egll-vrps-vrps", symbol: "VRP", lineStyle: { color: [140, 140, 140] } });
  assert.equal(noOffsets?.text, "H Royal Devon & Exeter");
  assert.equal(noOffsets?.textStyle?.offset, undefined);
  assert.ok(run.warnings.some((warning) => /SYMBOL has a label and no offsets/.test(warning)), run.warnings.join("\n"));
});

test("a SYMBOL at a named fix takes the fix's position, and a single-space label draws no text", async () => {
  // TopSkyMaps.txt: SYMBOL:Fix:BIGNO: :17:-5.
  const bigno: [number, number] = [-600000, 6400000];
  const run = await runMaps(
    [...SYMBOLDEFS, ...COLOURS, "MAP:Fixes", "FOLDER:Fixes", "COLOR:Grey", "SYMBOL:Fix:BIGNO: :17:-5", "SYMBOL:Fix:BIGNO:BIGNO:17:-5"],
    {},
    { fix: [{ type: "Feature", geometry: { type: "Point", coordinates: bigno }, properties: { name: "BIGNO" } }] }
  );

  const features = run.layers["maps/fixes.geojson"].features;
  assert.deepEqual(features.map((feature) => (feature.geometry as GeoJSON.Point).coordinates), [bigno, bigno]);
  assert.equal(features[0].properties?.text, undefined);
  assert.deepEqual(features[1].properties?.textStyle, { color: [140, 140, 140], offset: [17, -5] });
});

test("a layer's header carries only the symbols its points name", async () => {
  const run = await runMaps([...SYMBOLDEFS, ...COLOURS, "MAP:Only Fix", "FOLDER:Fixes", "COLOR:Grey", "SYMBOL:fix:N051.40.00.000:W001.30.00.000"]);

  const layer = run.layers["maps/fixes.geojson"];
  assert.deepEqual(Object.keys(layer.symbols ?? {}), ["Fix"]);
  assert.equal(layer.features[0].properties?.symbol, "Fix", "the name is the SYMBOLDEF's own spelling");
  assert.deepEqual(Object.keys(layer), ["type", "name", "origin", "symbols", "items", "features"]);
});

test("a SYMBOL naming no SYMBOLDEF keeps the name and warns that it draws only from the package's shapes", async () => {
  const run = await runMaps([...COLOURS, "MAP:Shapes", "FOLDER:Fixes", "COLOR:Grey", "SYMBOL:Heliport:N051.40.00.000:W001.30.00.000"]);

  assert.equal(run.layers["maps/fixes.geojson"].features[0].properties?.symbol, "Heliport");
  assert.equal(run.layers["maps/fixes.geojson"].symbols, undefined);
  assert.ok(run.warnings.some((warning) => /symbol "Heliport" is no SYMBOLDEF in this file/.test(warning)), run.warnings.join("\n"));
});

test("a partial ARC is a circle from up, clockwise; an elliptical one is a line; SETPIXEL and POLYGON fill", async () => {
  const run = await runMaps([
    "SYMBOLDEF:Odd",
    "ARC:0:0:5:0:90",
    "ARC:0:0:4:2:0:180",
    "SETPIXEL:1:1",
    "POLYGON:-1:-1:-1:1:1:1:1:-1",
    ...COLOURS,
    "MAP:Odd",
    "FOLDER:Fixes",
    "COLOR:Grey",
    "SYMBOL:Odd:N051.40.00.000:W001.30.00.000",
  ]);

  const [quarter, half, pixel, square] = run.layers["maps/fixes.geojson"].symbols?.Odd.elements ?? [];
  assert.deepEqual(quarter, { circle: { center: [0, 0], radius: 5, start: 0, end: 90 } });
  const line = (half as { line: [number, number][] }).line;
  assert.deepEqual(line[0], [4, 0]);
  assert.deepEqual(line[line.length - 1], [-4, 0]);
  assert.ok(line.every(([, y]) => y <= 0), "the top half, screen y up being negative");
  assert.deepEqual(pixel, { rect: { center: [1, 1], size: [1, 1] }, fill: true });
  assert.deepEqual(square, { polygon: [[-1, -1], [-1, 1], [1, 1], [1, -1]], fill: true });
});
