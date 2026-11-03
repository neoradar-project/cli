import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { convert } from "../src/commands/convert";
import { emitServerDataset, refusedReferenceData, ServerDatasetNse } from "../src/helper/server-dataset";
import { ALTIMETRY_FILENAME, ALTIMETRY_SCHEMA, HOLDS_FILENAME, HOLDS_SCHEMA, readReferenceData } from "../src/helper/reference-data";
import { formatReferenceJson } from "../src/helper/reference-data-writer";
import { ATCData } from "../src/definitions/package-atc-data";
import { AltimetryDocument, HoldsDocument } from "../src/definitions/reference-data";

const nse: ServerDatasetNse = { position: [], procedure: [], vor: [], ndb: [], fix: [], airport: [] };
const atc = {} as unknown as ATCData;

function environment(): string {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-refdata-"));
  fs.mkdirSync(path.join(envDir, "package", "datasets"), { recursive: true });
  fs.writeFileSync(path.join(envDir, "package", "manifest.json"), JSON.stringify({ version: "1.0.0", namespace: "egxx" }));
  fs.writeFileSync(path.join(envDir, "package", "datasets", "atc-data.json"), "{}");
  return envDir;
}

function withEnvironment(run: (envDir: string) => void): void {
  const envDir = environment();
  try {
    run(envDir);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
}

const write = (envDir: string, name: string, document: unknown): void => {
  fs.mkdirSync(path.join(envDir, "data"), { recursive: true });
  fs.writeFileSync(path.join(envDir, "data", name), typeof document === "string" ? document : JSON.stringify(document, null, 2));
};
const emitted = (envDir: string): Record<string, unknown> => JSON.parse(fs.readFileSync(emitServerDataset(envDir, atc, nse), "utf-8"));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const holds: HoldsDocument = {
  type: "FeatureCollection",
  sources: [{ name: "written by hand" }],
  features: [
    {
      type: "Feature",
      id: "lam",
      geometry: { type: "Point", coordinates: [0.151667, 51.646111] },
      properties: {
        fix: "LAM",
        name: "LAM",
        inboundCourse: { value: 263, reference: "magnetic" },
        turnDirection: "left",
        lowerLimit: { value: 8000, uom: "FT" },
        upperLimit: { value: 170, uom: "FL" },
        minimumLevels: [{ rule: "transitionLevel", airport: "EGLL", plusLevels: 1 }],
        blockedLevels: [{ value: 13000, uom: "FT" }],
        separatedHolds: [{ hold: "bnn", insertDistanceNm: 6 }],
      },
    },
    {
      type: "Feature",
      id: "bnn",
      geometry: { type: "Point", coordinates: [-0.549444, 51.726111] },
      properties: {
        fix: "BNN",
        name: "BNN",
        inboundCourse: { value: 296, reference: "magnetic" },
        turnDirection: "right",
        outboundLeg: { timeMin: 1 },
        lowerLimit: { value: 7000, uom: "FT" },
        upperLimit: { value: 15000, uom: "FT" },
        minimumLevels: [{ rule: "transitionLevel", airport: "EGLL", plusLevels: 0, floor: { value: 8000, uom: "FT" }, whenRunway: { designator: "27R", use: "any" } }],
      },
    },
  ],
};

const altimetry: AltimetryDocument = {
  sources: [{ name: "written by hand" }],
  transitionLevels: [
    { id: "uk", bands: [{ belowHpa: 978, aboveTransitionAltitudeFt: 3000 }, { belowHpa: 1013, aboveTransitionAltitudeFt: 2000 }, { aboveTransitionAltitudeFt: 1000 }] },
    { id: "fixed", bands: [{ flightLevel: 70 }] },
  ],
  airfields: [
    { icao: "EGLL", transitionAltitudeFt: 6000, qnh1013IsHigh: true, transitionLevel: { table: "uk" } },
    { icao: "EGKK", transitionAltitudeFt: 6000, transitionLevel: { table: "uk", lowestQnhOf: ["EGLL"] } },
    { icao: "EG", transitionLevel: { table: "fixed" } },
  ],
  tmas: [{ name: "LTMA", description: "London TMA", transitionAltitudeFt: 6000, transitionLevel: { table: "uk", lowestQnhOf: ["EGLL"] } }],
  regions: [{ name: "London", airfields: ["EGLL"], adjustmentHpa: 0 }],
  areas: [
    { transitionAltitudeFt: 8000, circle: { center: [11.5, 54.2], radiusNm: 50 } },
    { name: "box", transitionAltitudeFt: 7000, polygon: [[10, 54], [20, 54], [20, 52], [10, 52]] },
  ],
};

test("data/holds.geojson and data/altimetry.json are carried in the envelope under holds and altimetry, without the editor's $schema", () => {
  withEnvironment((envDir) => {
    write(envDir, HOLDS_FILENAME, { $schema: HOLDS_SCHEMA, ...holds });
    write(envDir, ALTIMETRY_FILENAME, { $schema: ALTIMETRY_SCHEMA, ...altimetry });
    const raw = fs.readFileSync(emitServerDataset(envDir, atc, nse), "utf-8");
    assert.ok(raw.includes(`"areaActivation":{},"holds":${JSON.stringify(holds)},"altimetry":${JSON.stringify(altimetry)},"atcData":`));
    assert.deepEqual(JSON.parse(raw).holds, holds);
    assert.deepEqual(JSON.parse(raw).altimetry, altimetry);
  });
});

test("each data/ file is optional, and one alone gives its key alone", () => {
  withEnvironment((envDir) => {
    const none = emitted(envDir);
    assert.ok(!("holds" in none) && !("altimetry" in none));
    write(envDir, ALTIMETRY_FILENAME, altimetry);
    const only = emitted(envDir);
    assert.ok(!("holds" in only));
    assert.deepEqual(only.altimetry, altimetry);
  });
});

test("an altimetry file of sources alone is read: every section is optional", () => {
  withEnvironment((envDir) => {
    write(envDir, ALTIMETRY_FILENAME, { sources: [{ name: "nothing yet" }] });
    assert.deepEqual(emitted(envDir).altimetry, { sources: [{ name: "nothing yet" }] });
  });
});

type Refusal = [string, string, (document: any) => unknown, RegExp];

const refused: Refusal[] = [
  ["holds that are not JSON", HOLDS_FILENAME, () => "{ nope", /holds\.geojson is not readable JSON/],
  ["a hold key the format has not", HOLDS_FILENAME, (d: any) => ((d.features[0].properties.colour = "red"), d), /features\/0\/properties\/colour: not a key/],
  ["a hold with no sources", HOLDS_FILENAME, (d: any) => ((d.sources = []), d), /sources/],
  ["a hold id used twice", HOLDS_FILENAME, (d: any) => ((d.features[1].id = "lam"), d), /hold id "lam" is used twice/],
  ["a separated hold that is no hold", HOLDS_FILENAME, (d: any) => ((d.features[0].properties.separatedHolds[0].hold = "big"), d), /lam\/separatedHolds: "big" names no hold/],
  ["a hold separated from itself", HOLDS_FILENAME, (d: any) => ((d.features[0].properties.separatedHolds[0].hold = "lam"), d), /lam\/separatedHolds: names the hold itself/],
  ["a level in metres", HOLDS_FILENAME, (d: any) => ((d.features[0].properties.lowerLimit.uom = "M"), d), /lowerLimit\/uom/],
  ["an outbound leg as both time and distance", HOLDS_FILENAME, (d: any) => ((d.features[1].properties.outboundLeg = { timeMin: 1, distanceNm: 4 }), d), /outboundLeg/],
  ["a runway designator that is no runway", HOLDS_FILENAME, (d: any) => ((d.features[1].properties.minimumLevels[0].whenRunway.designator = "27X"), d), /whenRunway\/designator/],
  ["altimetry that is not JSON", ALTIMETRY_FILENAME, () => "[", /altimetry\.json is not readable JSON/],
  ["no sources", ALTIMETRY_FILENAME, (d: any) => (delete d.sources, d), /sources/],
  ["a table named twice", ALTIMETRY_FILENAME, (d: any) => ((d.transitionLevels[1].id = "uk"), d), /transitionLevels: "uk" is named twice/],
  ["a band with both kinds of level", ALTIMETRY_FILENAME, (d: any) => ((d.transitionLevels[1].bands[0].aboveTransitionAltitudeFt = 1000), d), /bands\/0/],
  ["a band before the last with no bound", ALTIMETRY_FILENAME, (d: any) => (delete d.transitionLevels[0].bands[1].belowHpa, d), /uk\/bands\/1: only the last band may leave out belowHpa/],
  ["a last band with a bound", ALTIMETRY_FILENAME, (d: any) => ((d.transitionLevels[1].bands[0].belowHpa = 1000), d), /fixed\/bands\/0: the last band holds every higher QNH/],
  ["bounds that do not rise", ALTIMETRY_FILENAME, (d: any) => ((d.transitionLevels[0].bands[1].belowHpa = 978), d), /uk\/bands\/1: belowHpa 978 does not rise above 978/],
  ["a table that is not there", ALTIMETRY_FILENAME, (d: any) => ((d.airfields[0].transitionLevel.table = "fr"), d), /airfields\/EGLL\/transitionLevel\/table: "fr" names no table/],
  ["a table adding to a transition altitude nobody wrote", ALTIMETRY_FILENAME, (d: any) => (delete d.airfields[1].transitionAltitudeFt, d), /airfields\/EGKK: table "uk" adds to the transition altitude/],
  ["an airfield written twice", ALTIMETRY_FILENAME, (d: any) => ((d.airfields[1].icao = "EGLL"), d), /airfields: "EGLL" is written twice/],
  ["an airfield after a prefix that takes it", ALTIMETRY_FILENAME, (d: any) => (d.airfields.push({ icao: "EGSS", transitionAltitudeFt: 6000 }), d), /airfields\/EGSS: never read, because the earlier entry "EG"/],
  ["a lower-case airfield", ALTIMETRY_FILENAME, (d: any) => ((d.airfields[0].icao = "egll"), d), /airfields\/0\/icao/],
  ["a TMA with no airfield setting its level", ALTIMETRY_FILENAME, (d: any) => (delete d.tmas[0].transitionLevel.lowestQnhOf, d), /tmas\/0\/transitionLevel/],
  ["a TMA written twice", ALTIMETRY_FILENAME, (d: any) => (d.tmas.push(clone(d.tmas[0])), d), /tmas: "LTMA" is written twice/],
  ["a region written twice", ALTIMETRY_FILENAME, (d: any) => (d.regions.push(clone(d.regions[0])), d), /regions: "London" is written twice/],
  ["a region with no airfield", ALTIMETRY_FILENAME, (d: any) => ((d.regions[0].airfields = []), d), /regions\/0\/airfields/],
  ["an area both circle and polygon", ALTIMETRY_FILENAME, (d: any) => ((d.areas[0].polygon = d.areas[1].polygon), d), /areas\/0/],
  ["a polygon of two points", ALTIMETRY_FILENAME, (d: any) => ((d.areas[1].polygon = [[10, 54], [20, 54]]), d), /areas\/1\/polygon/],
];

for (const [name, file, change, reason] of refused) {
  test(`a data/ file with ${name} stops the dataset with the reason and writes nothing`, () => {
    withEnvironment((envDir) => {
      write(envDir, HOLDS_FILENAME, file === HOLDS_FILENAME ? change(clone(holds)) : holds);
      write(envDir, ALTIMETRY_FILENAME, file === ALTIMETRY_FILENAME ? change(clone(altimetry)) : altimetry);
      assert.throws(() => emitServerDataset(envDir, atc, nse), reason);
      assert.match(refusedReferenceData(envDir) ?? "", reason);
      assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
    });
  });
}

test("refusedReferenceData gives nothing for read files or none", () => {
  withEnvironment((envDir) => {
    assert.equal(refusedReferenceData(envDir), undefined);
    write(envDir, HOLDS_FILENAME, holds);
    write(envDir, ALTIMETRY_FILENAME, altimetry);
    assert.equal(refusedReferenceData(envDir), undefined);
  });
});

test("a hold whose lower limit is above its upper limit is carried with a warning naming it, levels compared in feet", () => {
  withEnvironment((envDir) => {
    const inverted = clone(holds);
    inverted.features[1].properties.lowerLimit = { value: 2500, uom: "FT" };
    inverted.features[1].properties.upperLimit = { value: 400, uom: "FT" };
    inverted.features[0].properties.lowerLimit = { value: 160, uom: "FL" };
    write(envDir, HOLDS_FILENAME, inverted);
    write(envDir, ALTIMETRY_FILENAME, altimetry);
    const data = readReferenceData(envDir);
    assert.deepEqual(data.warnings, [{ file: "data/holds.geojson", message: "bnn: lowerLimit 2500 FT is above upperLimit 400 FT" }]);
    assert.deepEqual(emitted(envDir).holds, inverted);
  });
});

test("a minimum level reading an airport no entry works a transition level out for is carried with a warning", () => {
  withEnvironment((envDir) => {
    const noLevel = clone(altimetry);
    noLevel.airfields = [{ icao: "EGLL", transitionAltitudeFt: 6000 }];
    write(envDir, HOLDS_FILENAME, holds);
    write(envDir, ALTIMETRY_FILENAME, noLevel);
    assert.deepEqual(
      readReferenceData(envDir).warnings.map((warning) => warning.message),
      [
        "lam/minimumLevels: no transition level is worked out for EGLL in data/altimetry.json, so the rule refuses only below its floor",
        "bnn/minimumLevels: no transition level is worked out for EGLL in data/altimetry.json, so the rule refuses only below its floor",
      ]
    );
  });
});

test("a minimum level is read through an airfield prefix entry, as the server reads it", () => {
  withEnvironment((envDir) => {
    const prefixed = clone(holds);
    prefixed.features[0].properties.minimumLevels = [{ rule: "transitionLevel", airport: "EGSS", plusLevels: 0 }];
    prefixed.features[1].properties.minimumLevels = [];
    write(envDir, HOLDS_FILENAME, prefixed);
    write(envDir, ALTIMETRY_FILENAME, altimetry);
    assert.deepEqual(readReferenceData(envDir).warnings, []);
  });
});

test("the writer keeps a list of plain values on one line and indents the rest by two", () => {
  assert.equal(
    formatReferenceJson({ a: [1, 2], b: [{ c: "x" }], d: {}, e: [], f: undefined }),
    '{\n  "a": [1, 2],\n  "b": [\n    {\n      "c": "x"\n    }\n  ],\n  "d": {},\n  "e": []\n}'
  );
  assert.deepEqual(JSON.parse(formatReferenceJson(altimetry)), altimetry);
});

const tree = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true, recursive: true }).map((e) => `${e.parentPath ?? ""}/${e.name}:${e.isFile() ? fs.readFileSync(path.join(e.parentPath, e.name), "utf-8") : ""}`).sort();

test("convert against a refused data/ file stops with exit code 1 and leaves the package untouched", { timeout: 20000 }, async () => {
  const envDir = environment();
  const previousExitCode = process.exitCode;
  const errors: string[] = [];
  const realError = console.error;
  try {
    write(envDir, ALTIMETRY_FILENAME, { sources: [] });
    const before = tree(path.join(envDir, "package"));
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    await convert(envDir, true);
    assert.equal(process.exitCode, 1);
    assert.match(errors.join("\n"), /altimetry\.json is refused: sources/);
    assert.deepEqual(tree(path.join(envDir, "package")), before);
    assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
  } finally {
    console.error = realError;
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

// @schemas is found as every repo finds a sibling: NEORADAR_SCHEMAS_DIR, then an upward scan. Absent in CI: skip then.
const cliRoot = path.resolve(__dirname, "..", "..");
const schemasRoot = ((): string => {
  const fromEnv = process.env.NEORADAR_SCHEMAS_DIR;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const repos = JSON.parse(fs.readFileSync(path.join(cliRoot, "neoradar.repos.json"), "utf-8")).repos as Record<string, { defaultSubpaths: string[] }>;
  for (let dir = path.dirname(cliRoot); ; dir = path.dirname(dir)) {
    const found = [...repos["@schemas"].defaultSubpaths, "schemas"].map((sub) => path.join(dir, sub)).find((candidate) => fs.existsSync(path.join(candidate, "data")));
    if (found) return found;
    if (path.dirname(dir) === dir) return "";
  }
})();

for (const name of ["holds.schema.json", "altimetry.schema.json"]) {
  const original = schemasRoot && path.join(schemasRoot, "data", name);
  test(`the ${name} copy the convert checks against is @schemas' file`, { skip: !original || !fs.existsSync(original) }, () => {
    const vendored = path.join(cliRoot, "src", "definitions", name);
    assert.deepEqual(JSON.parse(fs.readFileSync(vendored, "utf-8")), JSON.parse(fs.readFileSync(original, "utf-8")));
  });
}
