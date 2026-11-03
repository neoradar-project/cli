import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { importTopSkyAltimetry, importTopSkyAltimetryCommand } from "../src/commands/import-topsky-altimetry";
import { ALTIMETRY_FILENAME, readReferenceData } from "../src/helper/reference-data";

const UK_LINES = [
  "QNHTL:EGAA,EGAC,EGGD,EGFF,EGSC,EGPH,EGPF,EGPK,EGHI,EGHH,EGNT:100,940,90,977,80,1014,70,1050,60   //EG6000",
  "QNHTL:EGBB,EGBE,EGNX,EGLL,EGKK,EGSS,EGGW,EGMC,EGPD,EGPB:100,940,90,977,80,1013,70,1050,60 //EG6000 1013 treated as high pressure",
  "QNHTL:EGCN,EGNM,EGGP,EGCC,EGSH,EGJ:90,940,80,977,70,1014,60,1050,50    //EG5000",
  "QNHTL:EG:70,940,60,977,50,1014,40,1050,30    //EG3000",
  "APPLINE:EGLL:27L:270.0:EGLL/27L",
].join("\r\n");

test("each QNHTL line is a table of flight levels, read by its airports in line order, the prefix last", () => {
  const { document, warnings } = importTopSkyAltimetry("TopSkyAirspace.txt", UK_LINES);
  assert.deepEqual(warnings, []);
  assert.equal(document?.transitionLevels?.length, 4);
  assert.deepEqual(document?.transitionLevels?.[1], {
    id: "topsky-line-2",
    description: "QNHTL, TopSkyAirspace.txt line 2",
    bands: [
      { flightLevel: 100, belowHpa: 940 },
      { flightLevel: 90, belowHpa: 977 },
      { flightLevel: 80, belowHpa: 1013 },
      { flightLevel: 70, belowHpa: 1050 },
      { flightLevel: 60 },
    ],
  });
  const airfields = document?.airfields ?? [];
  assert.equal(airfields.length, 11 + 10 + 6 + 1);
  assert.deepEqual(airfields[0], { icao: "EGAA", transitionLevel: { table: "topsky-line-1" } });
  assert.deepEqual(airfields[26], { icao: "EGJ", transitionLevel: { table: "topsky-line-3" } });
  assert.deepEqual(airfields[27], { icao: "EG", transitionLevel: { table: "topsky-line-4" } });
  assert.equal(document?.areas, undefined);
});

test("the guide's examples: a fixed level, a table, a circle and a polygon, in file order", () => {
  const { document, warnings } = importTopSkyAltimetry(
    "TopSkyAirspace.txt",
    [
      "QNHTL:XBZZ:80",
      "QNHTL:XB,XC:80,978,75,996,70",
      "TA_CIRCLE:8000:54.2:11.5:50.0",
      "TA_POLYGON:7000:54.0:10.0:54.0:20.0:52.0:20.0:52.0:10.0",
      "TA_CIRCLE:6000:N051.28.39.000:W000.27.41.000:10",
    ].join("\n")
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual(document?.transitionLevels?.map((table) => table.bands), [[{ flightLevel: 80 }], [{ flightLevel: 80, belowHpa: 978 }, { flightLevel: 75, belowHpa: 996 }, { flightLevel: 70 }]]);
  assert.deepEqual(document?.airfields?.map((airfield) => airfield.icao), ["XBZZ", "XB", "XC"]);
  assert.deepEqual(document?.areas?.slice(0, 2), [
    { transitionAltitudeFt: 8000, circle: { center: [11.5, 54.2], radiusNm: 50 } },
    { transitionAltitudeFt: 7000, polygon: [[10, 54], [20, 54], [20, 52], [10, 52]] },
  ]);
  const heathrow = document?.areas?.[2]?.circle?.center ?? [0, 0];
  assert.ok(Math.abs(heathrow[0] + 0.461388889) < 1e-6 && Math.abs(heathrow[1] - 51.4775) < 1e-6);
});

test("a table in inches of mercury times 100 is carried in hPa, unrounded", () => {
  const { document } = importTopSkyAltimetry("TopSkyAirspace.txt", "QNHTL:KJFK:190,2992,180");
  const below = document?.transitionLevels?.[0].bands[0].belowHpa ?? 0;
  assert.ok(Math.abs(below - 1013.2075) < 1e-3);
  assert.notEqual(below, Math.round(below));
});

const warned: [string, string, RegExp][] = [
  ["an even level list", "QNHTL:EGLL:70,1013", /must end with a level after its last QNH/],
  ["a level that is not a flight level", "QNHTL:EGLL:A60,1013,70", /transition level "A60"/],
  ["a QNH that does not rise", "QNHTL:EGLL:90,1013,80,1000,70", /QNH 1000 does not rise/],
  ["hPa and inches in one line", "QNHTL:EGLL:90,1013,80,2992,70", /mixes hPa and inches/],
  ["an airport named after a prefix that takes it", "QNHTL:EG:70\nQNHTL:EGLL:80", /EGLL is never read, because the earlier entry EG/],
  ["a code that is no airport", "QNHTL:EG-LL:70", /"EG-LL" is neither/],
  ["a transition altitude that is not feet", "TA_CIRCLE:FL60:54.2:11.5:50.0", /transition altitude "FL60"/],
  ["a radius out of range", "TA_CIRCLE:6000:54.2:11.5:0", /radius "0"/],
  ["a position that cannot be read", "TA_CIRCLE:6000:54.2:east:10", /position "54.2" "east"/],
  ["a polygon of two points", "TA_POLYGON:7000:54.0:10.0:54.0:20.0", /at least three/],
];

for (const [name, text, reason] of warned) {
  test(`a line with ${name} is warned about, naming the line, and not imported`, () => {
    const { document, warnings } = importTopSkyAltimetry("TopSkyAirspace.txt", text);
    assert.ok(warnings.some((warning) => reason.test(warning) && /^TopSkyAirspace\.txt:\d+: /.test(warning)), warnings.join("\n"));
    assert.ok((document?.transitionLevels?.length ?? 0) + (document?.areas?.length ?? 0) <= 1);
  });
}

test("a file with nothing to import writes nothing", () => {
  assert.equal(importTopSkyAltimetry("TopSkyAirspace.txt", "APPLINE:EGLL:27L:270.0:EGLL/27L\nLEVELS:*:15,20,30").document, undefined);
});

test("the command writes data/altimetry.json the convert reads, and refuses to replace it without --overwrite", () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-topsky-alt-"));
  const previousExitCode = process.exitCode;
  const realError = console.error;
  const realLog = console.log;
  const errors: string[] = [];
  try {
    fs.mkdirSync(path.join(envDir, "topsky"));
    fs.writeFileSync(path.join(envDir, "topsky", "TopSkyAirspace.txt"), UK_LINES);
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    console.log = () => undefined;

    importTopSkyAltimetryCommand(envDir, false);
    const written = fs.readFileSync(path.join(envDir, "data", ALTIMETRY_FILENAME), "utf-8");
    assert.equal(JSON.parse(readReferenceData(envDir).altimetry ?? "{}").transitionLevels.length, 4);

    fs.writeFileSync(path.join(envDir, "data", ALTIMETRY_FILENAME), "edited");
    importTopSkyAltimetryCommand(envDir, false);
    assert.equal(process.exitCode, 1);
    assert.match(errors.join("\n"), /already exists.*--overwrite/);
    assert.equal(fs.readFileSync(path.join(envDir, "data", ALTIMETRY_FILENAME), "utf-8"), "edited");

    process.exitCode = previousExitCode;
    importTopSkyAltimetryCommand(envDir, true);
    assert.equal(fs.readFileSync(path.join(envDir, "data", ALTIMETRY_FILENAME), "utf-8"), written);
  } finally {
    console.error = realError;
    console.log = realLog;
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});
