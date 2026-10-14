import test from "node:test";
import assert from "node:assert/strict";

import { runMaps } from "./topsky-map-run";

// FILTER_ASR (the UK writes the old spelling, ASRDATA) as the tags on every drawing after it. The
// lines are the UK vAcc's TopSkyMaps.txt as it stands, and each test is named for what it pins.

const TEST_MAP = ["MAP:Test", "FOLDER:Test", "COLOR:Active_Map_Type_3"];

async function drawnIn(lines: string[]) {
  const run = await runMaps(lines);
  const layer = run.layers["maps/test.geojson"];
  assert.ok(layer, run.warnings.join("\n"));
  return {
    tags: layer.features.map((feature) => feature.properties?.tags ?? null),
    header: (layer as { tags?: string[] }).tags,
    warnings: run.warnings,
  };
}

test("ASRDATA tags every drawing after it, lowercased, and the header lists the tags", async () => {
  const { tags, header } = await drawnIn([
    ...TEST_MAP,
    "ZOOM:5",
    "STYLE:Solid:1",
    "ASRDATA:Centrelines",
    "LINE:N054.38.42.829:W006.15.40.900:N054.34.55.214:W006.29.45.712",
    "TEXT:N051.50.35.000:W002.39.35.000:FL125C",
  ]);

  assert.deepEqual(tags, [["centrelines"], ["centrelines"]]);
  assert.deepEqual(header, ["centrelines"]);
});

test("lines drawn before an ASRDATA line keep no tags, and those after it carry them", async () => {
  const { tags } = await drawnIn([
    ...TEST_MAP,
    "LINE:N052.17.02.000:W002.12.51.000:N052.06.48.000:W002.01.48.000",
    "LINE:N052.06.48.000:W002.01.48.000:N051.57.03.000:W002.16.33.000",
    "ASRDATA:AirspaceBases",
    "COLOR:Active_Map_Type_3",
    "TEXT:N051.50.35.000:W002.39.35.000:FL125C",
    "LINE:N052.05.26.000:W002.30.50.000:N052.17.02.000:W002.12.51.000",
  ]);

  assert.deepEqual(tags, [null, ["airspacebases"], ["airspacebases"]]);
});

test("ASRDATA:* clears the tags, as FILTER_ASR_OFF and FILTERS_OFF do", async () => {
  for (const clear of ["ASRDATA:*", "FILTER_ASR_OFF", "FILTERS_OFF"]) {
    const { tags } = await drawnIn([
      ...TEST_MAP,
      "ASRDATA:AirspaceBases",
      "TEXT:N052.08.00.000:W002.15.00.000:FL75C",
      clear,
      "TEXT:N052.20.50.000:W002.33.45.000:FL175C",
    ]);

    assert.deepEqual(tags, [["airspacebases"], null], clear);
  }
});

test("FILTER_ASR names several items, each once in order, whatever their case", async () => {
  const { tags, header } = await drawnIn([...TEST_MAP, "FILTER_ASR:NERC,Fixes,nerc", "TEXT:N052.08.00.000:W002.15.00.000:FL75C"]);

  assert.deepEqual(tags, [["nerc", "fixes"]]);
  assert.deepEqual(header, ["nerc", "fixes"]);
});

test("a map starts with no tags, whatever the map before it set", async () => {
  const run = await runMaps([
    "MAP:First",
    "FOLDER:Test",
    "ASRDATA:Ticks",
    "TEXT:N052.08.00.000:W002.15.00.000:A",
    "MAP:Second",
    "FOLDER:Test",
    "TEXT:N052.20.50.000:W002.33.45.000:B",
  ]);

  assert.deepEqual(
    run.layers["maps/test.geojson"].features.map((feature) => feature.properties?.tags ?? null),
    [["ticks"], null]
  );
});

test("a layer whose drawings carry no tags writes no header tags", async () => {
  const { header } = await drawnIn([...TEST_MAP, "TEXT:N052.08.00.000:W002.15.00.000:FL75C"]);

  assert.equal(header, undefined);
});

test("FILTER_ASR naming no item tags nothing, and says so", async () => {
  const { tags, warnings } = await drawnIn([...TEST_MAP, "FILTER_ASR:", "TEXT:N052.08.00.000:W002.15.00.000:FL75C"]);

  assert.deepEqual(tags, [null]);
  assert.ok(warnings.some((warning) => /FILTER_ASR names no item/.test(warning)), warnings.join("\n"));
});
