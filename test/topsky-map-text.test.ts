import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// TEXT, FONTSIZE, FONTSTYLE and TEXTALIGN, pinned on lines of the UK vAcc's TopSkyMaps.txt.

const COLOURS = ["COLORDEF:Grey:120:120:120"];
const AT = "N051.50.35.000:W002.39.35.000";

function points(run: Awaited<ReturnType<typeof runMaps>>, layer: string): Record<string, unknown>[] {
  return (run.layers[layer]?.features ?? []).filter((feature) => feature.geometry.type === "Point").map((feature) => feature.properties ?? {});
}

test("a TEXT line is a point carrying its label as text, in the map's colour", async () => {
  // TopSkyMaps.txt 1662 to 1663.
  const run = await runMaps([...COLOURS, "MAP:Cotswold CTA 15", "FOLDER:Airspace Bases", "COLOR:Grey", `TEXT:${AT}:FL125C`]);

  assert.deepEqual(points(run, "maps/airspace-bases.geojson"), [
    { type: "Airspace Bases", uuid: "cotswold-cta-15-airspace-bases", text: "FL125C", textStyle: { color: [120, 120, 120] } },
  ]);
});

test("a TEXT line's offsets are the label's pixel offset, right and down positive", async () => {
  // TopSkyMaps.txt 6573.
  const run = await runMaps([...COLOURS, "MAP:Scale", "FOLDER:Scale Markers", "COLOR:Grey", "TEXT:N051.35.27.564:E000.44.55.904:2:0:+5"]);

  assert.deepEqual(points(run, "maps/scale-markers.geojson")[0].textStyle, { color: [120, 120, 120], offset: [0, 5] });
});

test("FONTSIZE scales, sets or shifts the size of every label after it, and FONTSIZE:0 clears it", async () => {
  // TopSkyMaps.txt: FONTSIZE:*:.75 on 20 maps.
  const run = await runMaps([
    ...COLOURS,
    "MAP:Sizes",
    "FOLDER:Text",
    "COLOR:Grey",
    "FONTSIZE:*:.75",
    `TEXT:${AT}:A`,
    "FONTSIZE:=:14",
    `TEXT:${AT}:B`,
    "FONTSIZE:-:2",
    `TEXT:${AT}:C`,
    "FONTSIZE:0",
    `TEXT:${AT}:D`,
  ]);

  assert.deepEqual(
    points(run, "maps/text.geojson").map((point) => point.textStyle),
    [
      { color: [120, 120, 120], fontScale: 0.75 },
      { color: [120, 120, 120], fontSize: 14 },
      { color: [120, 120, 120], fontSizeDelta: -2 },
      { color: [120, 120, 120] },
    ]
  );
});

test("FONTSTYLE writes the weight and italic, and a FONTSTYLE in one map is not carried into the next", async () => {
  const run = await runMaps([...COLOURS, "MAP:Bold", "FOLDER:Text", "COLOR:Grey", "FONTSTYLE:700:1:0:0", `TEXT:${AT}:A`, "MAP:Plain", "FOLDER:Text", "COLOR:Grey", `TEXT:${AT}:B`]);

  assert.deepEqual(
    points(run, "maps/text.geojson").map((point) => point.textStyle),
    [{ color: [120, 120, 120], fontWeight: "700", italic: true }, { color: [120, 120, 120] }]
  );
});

test("TEXTALIGN before the first map is every map's default, and TEXT/ flags align one label", async () => {
  const run = await runMaps([...COLOURS, "TEXTALIGN:LT", "MAP:Aligned", "FOLDER:Text", "COLOR:Grey", `TEXT:${AT}:A`, `TEXT/RB:${AT}:B`, "TEXTALIGN:C", `TEXT:${AT}:C`, "MAP:Next", "FOLDER:Text", "COLOR:Grey", `TEXT:${AT}:D`]);

  assert.deepEqual(
    points(run, "maps/text.geojson").map((point) => point.textStyle),
    [
      { color: [120, 120, 120], anchor: "start", baseline: "top" },
      { color: [120, 120, 120], anchor: "end", baseline: "bottom" },
      { color: [120, 120, 120] },
      { color: [120, 120, 120], anchor: "start", baseline: "top" },
    ]
  );
});

test("a map that draws only text is written, where before it drew nothing and was dropped", async () => {
  const run = await runMaps([...COLOURS, "MAP:Only Text", "FOLDER:Text", "COLOR:Grey", `TEXT:${AT}:FL75`]);

  assert.deepEqual(run.layers["maps/text.geojson"].items, [{ uuid: "only-text-text", name: "Only Text" }]);
});

test("<VersionString> in a label is TopSky's //VERSION: string", async () => {
  const run = await runMaps(["//VERSION:UK 2026/10", ...COLOURS, "MAP:Version", "FOLDER:Text", "COLOR:Grey", `TEXT:${AT}:AIRAC <VersionString>`]);

  assert.equal(points(run, "maps/text.geojson")[0].text, "AIRAC UK 2026/10");
});

test("a TEXT line with no label or unreadable offsets draws nothing and is warned about", async () => {
  const run = await runMaps([...COLOURS, "MAP:Bad", "FOLDER:Text", "COLOR:Grey", `TEXT:${AT}: `, `TEXT:${AT}:A:left:up`, `TEXT:${AT}:B`]);

  assert.deepEqual(points(run, "maps/text.geojson").map((point) => point.text), ["B"]);
  assert.ok(run.warnings.some((warning) => /TEXT has no label/.test(warning)), run.warnings.join("\n"));
  assert.ok(run.warnings.some((warning) => /label offset "left:up" is not two numbers/.test(warning)), run.warnings.join("\n"));
});
