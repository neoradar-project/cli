import test from "node:test";
import assert from "node:assert/strict";

import { lineStyles, runMaps } from "./topsky-map-run";

// STYLE and LINESTYLEDEF, pinned on lines of the UK vAcc's TopSkyMaps.txt. The built-in dash
// patterns are GDI's for a one-pixel pen and are not yet matched against a TopSky screenshot.

const COLOURS = ["COLORDEF:Grey:80:80:80"];
const A = "N052.12.00.000:W003.21.47.000";
const B = "N053.10.17.000:W003.17.25.000";
const C = "N053.19.08.000:W003.22.00.000";

test("STYLE:dot:1 draws the lines after it as GDI's one-pixel dot", async () => {
  // TopSkyMaps.txt 2152 to 2156, the coordinates cut short.
  const run = await runMaps([...COLOURS, "MAP:Barnsley", "FOLDER:ASRs", "COLOR:Grey", "STYLE:dot:1", `COORD:${A}`, `COORD:${B}`, "COORDLINE"]);

  assert.deepEqual(lineStyles(run, "maps/asrs.geojson"), [{ color: [80, 80, 80], width: 1, dashArray: [3, 3] }]);
});

test("a LINESTYLEDEF array is the dash pattern of a STYLE line naming it", async () => {
  // TopSkyMaps.txt: LINESTYLEDEF:largedash before the first map; MAP:Clacton RMR.
  const run = await runMaps([
    ...COLOURS,
    "LINESTYLEDEF:largedash:solid:-:12,12",
    "MAP:Clacton RMR",
    "FOLDER:Radar Monitored Routes",
    "COLOR:Grey",
    "STYLE:largedash:1",
    `LINE:${A}:${B}`,
  ]);

  assert.deepEqual(lineStyles(run, "maps/radar-monitored-routes.geojson"), [{ color: [80, 80, 80], width: 1, dashArray: [12, 12] }]);
});

test("a STYLE line ends the run of LINEs before it, so each keeps the style it was drawn in", async () => {
  const run = await runMaps([...COLOURS, "MAP:Two", "FOLDER:Lines", "COLOR:Grey", "STYLE:solid:2", `LINE:${A}:${B}`, "STYLE:dash", `LINE:${B}:${C}`]);

  assert.deepEqual(lineStyles(run, "maps/lines.geojson"), [
    { color: [80, 80, 80], width: 2 },
    { color: [80, 80, 80], width: 1, dashArray: [18, 6] },
  ]);
});

test("each built-in style is GDI's pattern, and the Null style draws nothing", async () => {
  const styles = ["DashDot", "DashDotDot", "Alternate", "Null"];
  const run = await runMaps([...COLOURS, "MAP:All", "FOLDER:Lines", "COLOR:Grey", ...styles.flatMap((style) => [`STYLE:${style}`, `LINE:${A}:${B}`])]);

  assert.deepEqual(lineStyles(run, "maps/lines.geojson"), [
    { color: [80, 80, 80], width: 1, dashArray: [9, 6, 3, 6] },
    { color: [80, 80, 80], width: 1, dashArray: [9, 3, 3, 3, 3, 3] },
    { color: [80, 80, 80], width: 1, dashArray: [1, 1] },
    { color: [80, 80, 80], width: 1, opacity: 0 },
  ]);
});

test("an odd LINESTYLEDEF array repeats with dashes and spaces swapped, as GDI draws it", async () => {
  const run = await runMaps([...COLOURS, "LINESTYLEDEF:odd:Solid:-:6,2,2", "MAP:Odd", "FOLDER:Lines", "COLOR:Grey", "STYLE:odd", `LINE:${A}:${B}`]);

  assert.deepEqual(lineStyles(run, "maps/lines.geojson"), [{ color: [80, 80, 80], width: 1, dashArray: [6, 2, 2, 6, 2, 2] }]);
});

test("a map with no STYLE line writes no width and no dashes, so the layer's own style applies", async () => {
  const run = await runMaps([...COLOURS, "MAP:Plain", "FOLDER:Lines", "COLOR:Grey", `LINE:${A}:${B}`]);

  assert.deepEqual(lineStyles(run, "maps/lines.geojson"), [{ color: [80, 80, 80] }]);
});

test("a style nothing defines and a width that is no number are warned about and draw solid and 1 pixel", async () => {
  const run = await runMaps([...COLOURS, "MAP:Bad", "FOLDER:Lines", "COLOR:Grey", "STYLE:Wavy:thick", `LINE:${A}:${B}`]);

  assert.deepEqual(lineStyles(run, "maps/lines.geojson"), [{ color: [80, 80, 80], width: 1 }]);
  assert.ok(run.warnings.some((warning) => /line style "Wavy" is neither a built-in style nor a LINESTYLEDEF/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /line width "thick" is not a positive number/.test(warning)), run.warnings.join("\n"));
});

test("a style set in one map is not carried into the next", async () => {
  const run = await runMaps([...COLOURS, "MAP:First", "FOLDER:Lines", "COLOR:Grey", "STYLE:dot:2", `LINE:${A}:${B}`, "MAP:Second", "FOLDER:Lines", "COLOR:Grey", `LINE:${B}:${C}`]);

  assert.deepEqual(lineStyles(run, "maps/lines.geojson"), [{ color: [80, 80, 80], width: 2, dashArray: [3, 3] }, { color: [80, 80, 80] }]);
});

test("ZOOM writes a minimum pixels per nautical mile on every drawing after it, and a negative ZOOM a maximum", async () => {
  // TopSkyMaps.txt carries ZOOM:5 on 188 maps; ZOOM:9 and ZOOM:-12 are the other spellings the guide allows.
  const run = await runMaps([
    ...COLOURS,
    "MAP:Zoomed",
    "FOLDER:Lines",
    "COLOR:Grey",
    `LINE:${A}:${B}`,
    "ZOOM:5",
    `LINE:${B}:${C}`,
    "ZOOM:9",
    "ZOOM:-12",
    `LINE:${C}:${A}`,
  ]);

  const features = run.layers["maps/lines.geojson"].features;
  assert.deepEqual(
    features.map((feature) => [feature.properties?.minPixelsPerNm, feature.properties?.maxPixelsPerNm]),
    [[undefined, undefined], [5, undefined], [9, 12]]
  );
});

test("a later ZOOM below an earlier one changes nothing, as TopSky never reads past the first", async () => {
  const run = await runMaps([...COLOURS, "MAP:Order", "FOLDER:Lines", "COLOR:Grey", "ZOOM:10", "ZOOM:5", `LINE:${A}:${B}`, "MAP:Next", "FOLDER:Lines", "COLOR:Grey", `LINE:${B}:${C}`]);

  assert.deepEqual(run.layers["maps/lines.geojson"].features.map((feature) => feature.properties?.minPixelsPerNm), [10, undefined]);
});

test("LAYER is the item's order, and a map with none writes no order", async () => {
  // TopSkyMaps.txt: MAP:Cotswold CTA 17 OCAS carries LAYER:-1.
  const run = await runMaps([...COLOURS, "MAP:Cotswold CTA 17 OCAS", "FOLDER:Conditional Airspace", "LAYER:-1", "COLOR:Grey", `LINE:${A}:${B}`, "MAP:Plain", "FOLDER:Conditional Airspace", "COLOR:Grey", `LINE:${B}:${C}`]);

  assert.deepEqual(run.layers["maps/conditional-airspace.geojson"].items, [
    { uuid: "cotswold-cta-17-ocas-conditional-airspace", name: "Cotswold CTA 17 OCAS", order: -1 },
    { uuid: "plain-conditional-airspace", name: "Plain" },
  ]);
});

test("a LAYER outside the guide's range is warned about and the map stays in layer 1", async () => {
  const run = await runMaps([...COLOURS, "MAP:Odd", "FOLDER:Lines", "LAYER:0", "COLOR:Grey", `LINE:${A}:${B}`]);

  assert.deepEqual(run.layers["maps/lines.geojson"].items, [{ uuid: "odd-lines", name: "Odd" }]);
  assert.ok(run.warnings.some((warning) => /LAYER needs a whole number/.test(warning)), run.warnings.join("\n"));
});
