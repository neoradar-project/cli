import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  dumpTable,
  importUkcp,
  importUkcpCommand,
  readUkcpDependencies,
  readUkcpSeed,
  sexagesimalDegrees,
  UK_TRANSITION_LEVEL_TABLE,
  UkcpDependencies,
  UkcpHold,
  UkcpHoldRestriction,
  UkcpNavaid,
  UkcpSeed,
} from "../src/commands/import-ukcp";
import { ALTIMETRY_FILENAME, HOLDS_FILENAME, readReferenceData } from "../src/helper/reference-data";
import { AltimetryAirfield, AltimetryDocument, HoldFeature, HoldLevel, HoldsDocument } from "../src/definitions/reference-data";

const hold = (overrides: Partial<UkcpHold>): UkcpHold => ({
  id: 1,
  navaid_id: 1,
  inbound_heading: 283,
  minimum_altitude: 7000,
  maximum_altitude: 15000,
  turn_direction: "left",
  outbound_leg_value: null,
  outbound_leg_unit: null,
  description: "WILLO",
  restrictions: [],
  deemed_separated_holds: [],
  fix: "WILLO",
  ...overrides,
});

const dependencies = (): UkcpDependencies => ({
  holds: [
    hold({ id: 1, navaid_id: 1, outbound_leg_value: 5.1, outbound_leg_unit: "nm", restrictions: [{ type: "minimum-level", level: "MSL", target: "EGKK" }], deemed_separated_holds: [{ hold_id: 2, vsl_insert_distance: 6 }] }),
    hold({
      id: 2,
      navaid_id: 2,
      fix: "LAM",
      description: "LAM",
      turn_direction: "right",
      outbound_leg_value: 1.5,
      outbound_leg_unit: "min",
      restrictions: [
        { type: "minimum-level", level: "MSL+1", target: "EGLL", override: 8000, runway: { designator: "27R", type: "any" } },
        { type: "level-block", levels: [13000] },
      ],
      deemed_separated_holds: [{ hold_id: 1, vsl_insert_distance: 6 }],
    }),
    hold({ id: 3, navaid_id: 3, fix: "TOMPO", description: "TOMPO" }),
    hold({ id: 4, navaid_id: 4, fix: "BIA", description: "TOMPO" }),
    hold({ id: 5, navaid_id: 5, fix: "SMOKI", description: "SMOKI - Prop Only" }),
    hold({ id: 6, navaid_id: 6, fix: "BHD", description: "BHD (unpublished)" }),
    hold({ id: 7, navaid_id: 99, fix: "NOWHERE", description: "NOWHERE" }),
  ],
  navaids: [
    { id: 1, identifier: "WILLO", latitude: "N050.59.06.000", longitude: "W000.11.30.000" },
    { id: 2, identifier: "LAM", latitude: "N051.38.46.000", longitude: "E000.09.06.000" },
    { id: 3, identifier: "TOMPO", latitude: "N050.48.12.000", longitude: "W001.36.00.500" },
    { id: 4, identifier: "BIA", latitude: "N050.46.37.000", longitude: "W001.50.31.000" },
    { id: 5, identifier: "SMOKI", latitude: "N053.00.00.000", longitude: "W002.00.00.000" },
    { id: 6, identifier: "BHD", latitude: "N050.23.53.000", longitude: "W003.29.36.000" },
    { id: 8, identifier: "TNT", latitude: "N053.03.14.000", longitude: "W001.40.12.000" },
  ],
  regions: [
    { id: 1, key: "ASR_LONDON", name: "London", adjustment: 0 },
    { id: 2, key: "ASR_CHATHAM", name: "Chatham", adjustment: -1 },
  ],
  updatedAt: { "holds.json": 1787740146, "navaids.json": 1757175553 },
  airfields: ["EGKK", "EGLL", "EGPF", "EGCC", "EGDK", "LCRA"],
});

const DUMP = [
  "CREATE TABLE `airfield` (",
  "  `id` int unsigned NOT NULL AUTO_INCREMENT,",
  "  `code` varchar(255) NOT NULL COMMENT 'ICAO code for the airfield',",
  "  `latitude` decimal(10,8) DEFAULT NULL,",
  "  `transition_altitude` mediumint unsigned NOT NULL,",
  "  `standard_high` tinyint(1) NOT NULL,",
  "  PRIMARY KEY (`id`)",
  ") ENGINE=InnoDB;",
  "INSERT INTO `airfield` VALUES (1,'EGKK',51.14,6000,1),(2,'EGLL',NULL,6000,1),(3,'EGPF',55.87,6000,0),(4,'EGCC',53.35,5000,1),(5,'EGBJ',51.89,3000,0);",
  "CREATE TABLE `msl_calculation_airfields` (",
  "  `id` bigint unsigned NOT NULL AUTO_INCREMENT,",
  "  `airfield_id` int unsigned NOT NULL,",
  "  `msl_airfield_id` int unsigned NOT NULL,",
  "  PRIMARY KEY (`id`)",
  ") ENGINE=InnoDB;",
  "INSERT INTO `msl_calculation_airfields` VALUES (1,1,2),(2,2,2),(3,3,3),(4,4,4),(5,4,2);",
  "CREATE TABLE `tma` (",
  "  `id` int unsigned NOT NULL AUTO_INCREMENT,",
  "  `name` varchar(255) NOT NULL,",
  "  `description` varchar(255) NOT NULL,",
  "  `transition_altitude` mediumint unsigned NOT NULL,",
  "  `standard_high` tinyint(1) NOT NULL,",
  "  `msl_airfield_id` int unsigned NOT NULL,",
  "  `created_at` timestamp NULL DEFAULT NULL,",
  "  PRIMARY KEY (`id`)",
  ") ENGINE=InnoDB;",
  "INSERT INTO `tma` VALUES (1,'LTMA','London TMA',6000,1,2,NULL),(2,'STMA','Scottish \\'TMA\\', north',6000,0,3,'2021-05-23 14:32:27');",
  "CREATE TABLE `altimeter_setting_region` (",
  "  `id` int unsigned NOT NULL AUTO_INCREMENT,",
  "  `key` varchar(255) NOT NULL,",
  "  `name` varchar(15) NOT NULL,",
  "  PRIMARY KEY (`id`)",
  ") ENGINE=InnoDB;",
  "INSERT INTO `altimeter_setting_region` VALUES (1,'ASR_LONDON','London'),(14,'ASR_CHATHAM','Chatham');",
  "CREATE TABLE `altimeter_setting_region_airfield` (",
  "  `id` bigint unsigned NOT NULL AUTO_INCREMENT,",
  "  `altimeter_setting_region_id` int unsigned NOT NULL,",
  "  `airfield_id` int unsigned NOT NULL,",
  "  PRIMARY KEY (`id`)",
  ") ENGINE=InnoDB;",
  "INSERT INTO `altimeter_setting_region_airfield` VALUES (1,1,2),(2,14,2),(3,14,1);",
  "-- Dump completed on 2022-07-30 16:24:51",
  "",
].join("\r\n");

function seedFrom(dump: string): UkcpSeed {
  const apiDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-ukcp-api-"));
  try {
    fs.mkdirSync(path.join(apiDir, "database", "schema"), { recursive: true });
    fs.writeFileSync(path.join(apiDir, "database", "schema", "mysql-schema.dump"), dump);
    return readUkcpSeed(apiDir);
  } finally {
    fs.rmSync(apiDir, { recursive: true, force: true });
  }
}

test("a dump table is read by column name, NULL as null and an escaped quote kept", () => {
  const rows = dumpTable(DUMP, "tma");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], { id: "2", name: "STMA", description: "Scottish 'TMA', north", transition_altitude: "6000", standard_high: "0", msl_airfield_id: "3", created_at: "2021-05-23 14:32:27" });
  assert.equal(rows[0].created_at, null);
  assert.equal(dumpTable(DUMP, "airfield")[1].latitude, null);
  assert.throws(() => dumpTable(DUMP, "stands"), /no table stands/);
});

test("a navaid position is read to the thousandth of a second, south and west negative", () => {
  assert.equal(sexagesimalDegrees("N050.59.06.000"), 50.985);
  assert.equal(sexagesimalDegrees("W000.11.30.000"), -0.191666667);
  assert.equal(sexagesimalDegrees("E000.02.05.320"), 0.034811111);
  assert.equal(sexagesimalDegrees("50.98"), null);
});

test("each hold becomes a point at its navaid with its facts in the format's names", () => {
  const { holds } = importUkcp(dependencies(), seedFrom(DUMP));
  const [willo, lam] = holds.features;
  assert.deepEqual(willo, {
    type: "Feature",
    id: "willo",
    geometry: { type: "Point", coordinates: [-0.191666667, 50.985] },
    properties: {
      fix: "WILLO",
      name: "WILLO",
      published: undefined,
      aircraft: undefined,
      inboundCourse: { value: 283, reference: "magnetic" },
      turnDirection: "left",
      outboundLeg: { distanceNm: 5.1 },
      lowerLimit: { value: 7000, uom: "FT" },
      upperLimit: { value: 15000, uom: "FT" },
      minimumLevels: [{ rule: "transitionLevel", airport: "EGKK", plusLevels: 0, floor: undefined, whenRunway: undefined }],
      blockedLevels: undefined,
      separatedHolds: [{ hold: "lam", insertDistanceNm: 6 }],
    },
  });
  assert.deepEqual(lam.properties.outboundLeg, { timeMin: 1.5 });
  assert.equal(lam.properties.turnDirection, "right");
  assert.deepEqual(lam.properties.minimumLevels, [
    { rule: "transitionLevel", airport: "EGLL", plusLevels: 1, floor: { value: 8000, uom: "FT" }, whenRunway: { designator: "27R", use: "any" } },
  ]);
  assert.deepEqual(lam.properties.blockedLevels, [{ value: 13000, uom: "FT" }]);
});

test("two holds of one name take the second's fix in its id, and the name says what is published and who may use it", () => {
  const { holds } = importUkcp(dependencies(), seedFrom(DUMP));
  assert.deepEqual(holds.features.map((feature) => feature.id), ["willo", "lam", "tompo", "tompo-bia", "smoki-prop-only", "bhd-unpublished"]);
  const byId = new Map(holds.features.map((feature) => [feature.id, feature.properties]));
  assert.equal(byId.get("tompo-bia")?.fix, "BIA");
  assert.equal(byId.get("tompo-bia")?.name, "TOMPO");
  assert.equal(byId.get("smoki-prop-only")?.aircraft, "propeller");
  assert.equal(byId.get("bhd-unpublished")?.published, false);
  assert.equal(byId.get("willo")?.published, undefined);
});

test("what the format cannot carry is a finding, never dropped silently", () => {
  const deps = dependencies();
  deps.holds[2].restrictions = [{ type: "minimum-level", level: "MSL+X", target: "EGLL" }, { type: "speed" } as UkcpHoldRestriction];
  deps.holds[3].outbound_leg_value = 2;
  deps.holds[3].outbound_leg_unit = "km";
  const { holds, findings } = importUkcp(deps, seedFrom(DUMP));
  assert.equal(holds.features.length, 6);
  assert.ok(findings.includes("hold 7 (NOWHERE): navaid 99 is not in navaids.json; the hold is not imported"));
  assert.ok(findings.includes("navaids.json: 1 navaids carry no hold and are not imported: TNT"));
  assert.ok(findings.some((finding) => finding.startsWith('hold 3 (TOMPO): restriction {"type":"minimum-level","level":"MSL+X"')));
  assert.ok(findings.some((finding) => finding.startsWith('hold 3 (TOMPO): restriction {"type":"speed"}')));
  assert.ok(findings.includes("hold 4 (TOMPO): outbound leg 2 km is not a time or a distance; written as the standard timing"));
});

test("the airfields, TMAs and regions are the seed data's, with the UK table and only the airfields that set another's level named", () => {
  const { altimetry, findings } = importUkcp(dependencies(), seedFrom(DUMP));
  assert.deepEqual(altimetry.transitionLevels, [UK_TRANSITION_LEVEL_TABLE]);
  assert.deepEqual(altimetry.airfields, [
    { icao: "EGKK", transitionAltitudeFt: 6000, qnh1013IsHigh: true, transitionLevel: { table: "uk", lowestQnhOf: ["EGLL"] } },
    { icao: "EGLL", transitionAltitudeFt: 6000, qnh1013IsHigh: true, transitionLevel: { table: "uk", lowestQnhOf: undefined } },
    { icao: "EGPF", transitionAltitudeFt: 6000, qnh1013IsHigh: false, transitionLevel: { table: "uk", lowestQnhOf: undefined } },
    { icao: "EGCC", transitionAltitudeFt: 5000, qnh1013IsHigh: true, transitionLevel: { table: "uk", lowestQnhOf: ["EGCC", "EGLL"] } },
    { icao: "EGBJ", transitionAltitudeFt: 3000, qnh1013IsHigh: false, transitionLevel: undefined },
  ]);
  assert.deepEqual(altimetry.tmas, [
    { name: "LTMA", description: "London TMA", transitionAltitudeFt: 6000, qnh1013IsHigh: true, transitionLevel: { table: "uk", lowestQnhOf: ["EGLL"] } },
    { name: "STMA", description: "Scottish 'TMA', north", transitionAltitudeFt: 6000, qnh1013IsHigh: false, transitionLevel: { table: "uk", lowestQnhOf: ["EGPF"] } },
  ]);
  assert.deepEqual(altimetry.regions, [
    { name: "London", airfields: ["EGLL"], adjustmentHpa: 0 },
    { name: "Chatham", airfields: ["EGLL", "EGKK"], adjustmentHpa: -1 },
  ]);
  assert.ok(findings.includes("airfields: 1 airfields have a transition altitude and no minimum stack level calculation in the seed data, so no transition level is worked out for them"));
  assert.equal(altimetry.sources[0].version, "dump completed 2022-07-30 16:24:51");
});

test("an airfield the plugin names today and the seed data lacks, and one the seed data has that the plugin dropped, are findings", () => {
  const { altimetry, findings } = importUkcp(dependencies(), seedFrom(DUMP));
  assert.ok(findings.includes("airfields.json: 2 airfields the plugin names today have no transition altitude in the seed data and are not imported: EGDK, LCRA"));
  assert.ok(findings.includes("airfields.json: 1 airfields of the seed data are no longer in the plugin's airfields and are imported as the seed data states them: EGBJ"));
  assert.ok(altimetry.airfields?.some((airfield) => airfield.icao === "EGBJ"));
});

test("the UK table reads the API's rule: 977 and 1012 low, 1013 high unless the airfield says otherwise", () => {
  const level = (qnh: number, transitionAltitudeFt: number, qnh1013IsHigh: boolean): number => {
    const read = qnh === 1013 && !qnh1013IsHigh ? 1012.5 : qnh;
    const band = UK_TRANSITION_LEVEL_TABLE.bands.find((candidate) => candidate.belowHpa === undefined || read < candidate.belowHpa);
    return transitionAltitudeFt + (band?.aboveTransitionAltitudeFt ?? NaN);
  };
  assert.equal(level(977, 6000, true), 9000);
  assert.equal(level(978, 6000, true), 8000);
  assert.equal(level(1012, 6000, true), 8000);
  assert.equal(level(1013, 6000, true), 7000);
  assert.equal(level(1013, 6000, false), 8000);
  assert.equal(level(1040, 5000, true), 6000);
});

function environmentWith(document: { holds: HoldsDocument; altimetry: AltimetryDocument }): string {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-ukcp-env-"));
  fs.mkdirSync(path.join(envDir, "data"));
  fs.writeFileSync(path.join(envDir, "data", HOLDS_FILENAME), JSON.stringify(document.holds));
  fs.writeFileSync(path.join(envDir, "data", ALTIMETRY_FILENAME), JSON.stringify(document.altimetry));
  return envDir;
}

test("the import passes the convert's own check", () => {
  const envDir = environmentWith(importUkcp(dependencies(), seedFrom(DUMP)));
  try {
    const data = readReferenceData(envDir);
    assert.ok(data.holds !== undefined && data.altimetry !== undefined);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("the command writes once and refuses to replace the vAcc's copy without --overwrite", () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-ukcp-cmd-"));
  const depsDir = path.join(envDir, "deps");
  const apiDir = path.join(envDir, "api");
  const previousExitCode = process.exitCode;
  const realError = console.error;
  const realLog = console.log;
  const errors: string[] = [];
  try {
    fs.mkdirSync(depsDir);
    const deps = dependencies();
    fs.writeFileSync(path.join(depsDir, "holds.json"), JSON.stringify(deps.holds));
    fs.writeFileSync(path.join(depsDir, "navaids.json"), JSON.stringify(deps.navaids));
    fs.writeFileSync(path.join(depsDir, "altimeter-setting-regions.json"), JSON.stringify(deps.regions));
    fs.mkdirSync(path.join(apiDir, "database", "schema"), { recursive: true });
    fs.writeFileSync(path.join(apiDir, "database", "schema", "mysql-schema.dump"), DUMP);
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    console.log = () => undefined;

    importUkcpCommand(envDir, depsDir, apiDir, false);
    const written = fs.readFileSync(path.join(envDir, "data", HOLDS_FILENAME), "utf-8");
    assert.equal(JSON.parse(written).features.length, 6);
    assert.ok(written.includes('"coordinates": [-0.191666667, 50.985]'));

    fs.writeFileSync(path.join(envDir, "data", HOLDS_FILENAME), "edited by the vAcc");
    importUkcpCommand(envDir, depsDir, apiDir, false);
    assert.equal(process.exitCode, 1);
    assert.match(errors.join("\n"), /already exist.*--overwrite/);
    assert.equal(fs.readFileSync(path.join(envDir, "data", HOLDS_FILENAME), "utf-8"), "edited by the vAcc");

    process.exitCode = previousExitCode;
    importUkcpCommand(envDir, depsDir, apiDir, true);
    assert.equal(fs.readFileSync(path.join(envDir, "data", HOLDS_FILENAME), "utf-8"), written);
  } finally {
    console.error = realError;
    console.log = realLog;
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

// The real files: the plugin's dependencies folder and a checkout of its API, named by environment
// variables because neither is a NeoRadar repo. Absent: skip.
const ukcpDependencies = process.env.NEORADAR_UKCP_DEPENDENCIES_DIR ?? "";
const ukcpApi = process.env.NEORADAR_UKCP_API_DIR ?? "";
const haveUkcp = ukcpDependencies !== "" && ukcpApi !== "" && fs.existsSync(path.join(ukcpDependencies, "holds.json")) && fs.existsSync(path.join(ukcpApi, "database", "schema", "mysql-schema.dump"));

const toFeet = (level: HoldLevel): number => (level.uom === "FL" ? level.value * 100 : level.value);
const toSexagesimal = (degrees: number, positive: string, negative: string, width: number): string => {
  const hemisphere = degrees < 0 ? negative : positive;
  const thousandths = Math.round(Math.abs(degrees) * 3600 * 1000);
  const whole = Math.floor(thousandths / 3600000);
  const minutes = Math.floor((thousandths % 3600000) / 60000);
  const seconds = (thousandths % 60000) / 1000;
  return `${hemisphere}${String(whole).padStart(width, "0")}.${String(minutes).padStart(2, "0")}.${seconds.toFixed(3).padStart(6, "0")}`;
};

// The plugin's own form of one restriction, so a hold's restrictions compare as a set.
const restrictionKey = (restriction: UkcpHoldRestriction): string =>
  JSON.stringify(Object.fromEntries(Object.entries(restriction).sort(([a], [b]) => a.localeCompare(b))));

// The plugin's hold written back from the format: every fact but the plugin's own numeric ids.
function backToUkcp(feature: HoldFeature, holdNumberOf: Map<string, number>): Omit<UkcpHold, "id" | "navaid_id"> & { navaid: Omit<UkcpNavaid, "id"> } {
  const p = feature.properties;
  const [lon, lat] = feature.geometry.coordinates;
  const leg = p.outboundLeg;
  const restrictions: UkcpHoldRestriction[] = (p.minimumLevels ?? []).map((rule) => ({
    type: "minimum-level",
    level: rule.plusLevels === 0 ? "MSL" : `MSL+${rule.plusLevels}`,
    target: rule.airport,
    ...(rule.floor ? { override: toFeet(rule.floor) } : {}),
    ...(rule.whenRunway ? { runway: { designator: rule.whenRunway.designator, type: rule.whenRunway.use ?? "any" } } : {}),
  }));
  if (p.blockedLevels) restrictions.push({ type: "level-block", levels: p.blockedLevels.map(toFeet) });
  return {
    navaid: { identifier: p.fix, latitude: toSexagesimal(lat, "N", "S", 3), longitude: toSexagesimal(lon, "E", "W", 3) },
    inbound_heading: p.inboundCourse.value,
    minimum_altitude: toFeet(p.lowerLimit),
    maximum_altitude: toFeet(p.upperLimit),
    turn_direction: p.turnDirection,
    outbound_leg_value: leg === undefined ? null : "timeMin" in leg ? leg.timeMin : leg.distanceNm,
    outbound_leg_unit: leg === undefined ? null : "timeMin" in leg ? "min" : "nm",
    description: p.name,
    restrictions: restrictions.sort((a, b) => restrictionKey(a).localeCompare(restrictionKey(b))),
    deemed_separated_holds: (p.separatedHolds ?? []).map((separated) => ({ hold_id: holdNumberOf.get(separated.hold) as number, vsl_insert_distance: separated.insertDistanceNm })),
    fix: p.fix,
  };
}

test("the UK import round-trips every fact of the plugin's files: all its holds, every airfield, TMA and region", { skip: !haveUkcp }, () => {
  const dependencies = readUkcpDependencies(ukcpDependencies);
  const seed = readUkcpSeed(ukcpApi);
  const { holds, altimetry } = importUkcp(dependencies, seed);

  assert.equal(dependencies.holds.length, 111);
  assert.equal(holds.features.length, dependencies.holds.length);
  const holdNumberOf = new Map(holds.features.map((feature, index) => [feature.id, dependencies.holds[index].id]));
  const navaids = new Map(dependencies.navaids.map((navaid) => [navaid.id, navaid]));
  holds.features.forEach((feature, index) => {
    const original = dependencies.holds[index];
    const { id: _id, navaid_id, ...facts } = original;
    const { id: _navaidId, ...navaid } = navaids.get(navaid_id) as UkcpNavaid;
    const expected = { ...facts, navaid, restrictions: [...facts.restrictions].sort((a, b) => restrictionKey(a).localeCompare(restrictionKey(b))) };
    assert.deepEqual(backToUkcp(feature, holdNumberOf), expected, `hold ${original.id} (${original.description})`);
  });

  const codeById = new Map(seed.airfields.map((airfield) => [airfield.id, airfield.code]));
  assert.equal(altimetry.airfields?.length, seed.airfields.length);
  for (const airfield of seed.airfields) {
    const entry: AltimetryAirfield | undefined = altimetry.airfields?.find((candidate) => candidate.icao === airfield.code);
    assert.ok(entry, airfield.code);
    assert.equal(entry.transitionAltitudeFt, airfield.transitionAltitude, airfield.code);
    assert.equal(entry.qnh1013IsHigh, airfield.standardHigh, airfield.code);
    const from = seed.mslCalculation.filter((row) => row.airfieldId === airfield.id).map((row) => codeById.get(row.mslAirfieldId));
    assert.deepEqual(from.length === 0 ? undefined : entry.transitionLevel?.lowestQnhOf ?? [airfield.code], from.length === 0 ? undefined : from, airfield.code);
    assert.equal(entry.transitionLevel?.table, from.length === 0 ? undefined : "uk", airfield.code);
  }

  assert.deepEqual(
    altimetry.tmas,
    seed.tmas.map((tma) => ({
      name: tma.name,
      description: tma.description,
      transitionAltitudeFt: tma.transitionAltitude,
      qnh1013IsHigh: tma.standardHigh,
      transitionLevel: { table: "uk", lowestQnhOf: [codeById.get(tma.mslAirfieldId)] },
    }))
  );

  const seedRegionId = new Map(seed.regions.map((region) => [region.key, region.id]));
  assert.deepEqual(
    altimetry.regions,
    dependencies.regions.map((region) => ({
      name: region.name,
      airfields: seed.regionMembers.filter((member) => member.regionId === seedRegionId.get(region.key)).map((member) => codeById.get(member.airfieldId)),
      adjustmentHpa: region.adjustment,
    }))
  );

  const envDir = environmentWith({ holds, altimetry });
  try {
    assert.ok(readReferenceData(envDir).holds !== undefined);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});
