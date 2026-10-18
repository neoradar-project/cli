import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Ora } from "ora";

import { eseParser } from "../src/commands/converter/ese";
import { atcData } from "../src/commands/converter/atc-data-parser";
import { ATCData } from "../src/definitions/package-atc-data";

const fakeSpinner = { text: "", info() {}, warn() {}, succeed() {}, fail() {} } as unknown as Ora;

const POSITIONS = [
  "[POSITIONS]",
  "MCR_CTR:Manchester Control:127.100:MCR:M:MCR:CTR:::0401:0407:N053.21.00.000:W002.16.00.000",
  "TMS_CTR:Thames Control:120.625:TMS:T:TMS:CTR:::0501:0507:N051.53.06.000:E000.14.05.000",
  "TCSE_CTR:Terminal South East:135.525:TCSE:S:TCSE:CTR:::0601:0607:N051.00.00.000:E000.14.05.000",
  "LLN_APP:Heathrow North:119.730:LLN:N:LLN:APP:::0701:0707:N051.28.40.000:W000.27.05.000",
  "",
];

async function convert(airspace: string[]): Promise<ATCData> {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-volume-order-"));
  try {
    const datasetsDir = path.join(envDir, "package", "datasets");
    fs.mkdirSync(datasetsDir, { recursive: true });
    fs.writeFileSync(
      path.join(envDir, "package", "manifest.json"),
      JSON.stringify({ name: "Test Package", id: "TEST_PACKAGE_1.2.3", version: "1.2.3", namespace: "testvacc", mapLayers: [] })
    );
    for (const type of ["vor", "ndb", "fix", "airport"]) {
      fs.writeFileSync(path.join(datasetsDir, `${type}.geojson`), JSON.stringify({ type: "FeatureCollection", features: [] }));
    }
    fs.writeFileSync(path.join(envDir, "test.ese"), [...POSITIONS, "[AIRSPACE]", ...airspace, ""].join("\n"));

    const eseResult = await eseParser.start(fakeSpinner, path.join(envDir, "test.ese"), datasetsDir, false);
    assert.ok(eseResult, "ESE parse must succeed for the fixture");
    return await atcData.parseAtcdata(envDir, eseResult.parsedEse);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
}

function volume(parsed: ATCData, identifier: string, id: string) {
  const found = parsed.sectors[identifier]?.volumes.find((v) => v.id === id);
  assert.ok(found, `${identifier}/${id} must be produced`);
  return found;
}

test("a volume's order is its SECTOR line's place across groups, not within its group", async () => {
  const parsed = await convert([
    "SECTOR:A1:0:100",
    "OWNER:MCR",
    "SECTOR:B1:0:100",
    "OWNER:TMS",
    "SECTOR:A2:0:100",
    "OWNER:MCR",
    "SECTOR:B2:0:100",
    "OWNER:TMS",
  ]);

  assert.equal(volume(parsed, "MCR", "A1").order, 0);
  assert.equal(volume(parsed, "TMS", "B1").order, 1);
  assert.equal(volume(parsed, "MCR", "A2").order, 2);
  assert.equal(volume(parsed, "TMS", "B2").order, 3);
});

test("an Only sector counts toward the order of the volumes after it", async () => {
  const parsed = await convert([
    "SECTOR:A1:0:100",
    "OWNER:MCR",
    "SECTOR:Only LLAPP:0:100",
    "OWNER:LLN:LLS",
    "SECTOR:Only LLDEP:0:100",
    "OWNER:LLN:LLS",
    "SECTOR:A2:0:100",
    "OWNER:MCR",
  ]);

  assert.equal(volume(parsed, "MCR", "A1").order, 0);
  assert.equal(volume(parsed, "MCR", "A2").order, 3);
});

test("a volume keeps its own owner list when another block with the same first owner lists different fallbacks", async () => {
  const parsed = await convert([
    "SECTOR:MCRAD_E:0:100",
    "OWNER:MCR",
    "SECTOR:MCRAD_W:0:100",
    "OWNER:MCR:TMS:TCSE",
  ]);

  assert.deepEqual(volume(parsed, "MCR", "MCRAD_E").owners, ["MCR"]);
  assert.deepEqual(volume(parsed, "MCR", "MCRAD_W").owners, ["MCR", "TMS", "TCSE"]);
  assert.equal("owners" in parsed.sectors["MCR"], false, "the sector carries no merged owner list");
});

test("the atc-data sector carries no owners while each volume keeps its own", async () => {
  const parsed = await convert([
    "SECTOR:A1:0:100",
    "OWNER:MCR:TMS",
    "SECTOR:A2:0:100",
    "OWNER:MCR:TCSE",
  ]);

  for (const sector of Object.values(parsed.sectors)) {
    assert.equal("owners" in sector, false, `sector ${sector.identifier} carries owners`);
  }
  assert.deepEqual(parsed.sectors["MCR"].volumes.map((v) => v.owners), [["MCR", "TMS"], ["MCR", "TCSE"]]);
});

test("two volumes with the same name keep distinct orders", async () => {
  const parsed = await convert([
    "SECTOR:DUP:0:100",
    "OWNER:MCR",
    "SECTOR:DUP:100:200",
    "OWNER:MCR:TMS",
  ]);

  const dups = parsed.sectors["MCR"].volumes.filter((v) => v.id === "DUP");
  assert.deepEqual(dups.map((v) => v.order), [0, 1]);
  assert.deepEqual(dups.map((v) => v.owners), [["MCR"], ["MCR", "TMS"]]);
});

test("an Only sector is kept as a border-less volume of its first owner with its own owners", async () => {
  const parsed = await convert([
    "SECTOR:A1:0:100",
    "OWNER:MCR",
    "SECTOR:Only LLAPP:0:0",
    "OWNER:LLN:TMS:TCSE",
    "SECTOR:Only LLDEP:0:0",
    "OWNER:LLN",
  ]);

  const handle = volume(parsed, "LLN", "Only LLAPP");
  assert.equal(handle.order, 1);
  assert.deepEqual(handle.owners, ["LLN", "TMS", "TCSE"]);
  assert.deepEqual(handle.definition, []);
  assert.equal(handle.floor, 0);
  assert.equal(handle.ceiling, 0);
  assert.deepEqual(parsed.sectors["LLN"].volumes.map((v) => v.id), ["Only LLAPP", "Only LLDEP"]);
});

test("an Only sector's owner tail is not merged into its group's owners or positions", async () => {
  const parsed = await convert([
    "SECTOR:A1:0:100",
    "OWNER:LLN:TMS",
    "SECTOR:Only LLAPP:0:0",
    "OWNER:LLN:TCSE:MCR",
  ]);

  assert.equal("owners" in parsed.sectors["LLN"], false, "the sector carries no merged owner list");
  assert.deepEqual(parsed.positions["MCR_CTR"].sectors, ["MCR"]);
  assert.deepEqual(parsed.positions["TCSE_CTR"].sectors, ["TCSE"]);
});

test("a DISPLAY rule under an Only sectorline survives on a border line of its own", async () => {
  const parsed = await convert([
    "SECTORLINE:EDGE_A",
    "COORD:N051.16.00.000:W000.46.00.000",
    "COORD:N051.17.00.000:W000.46.00.000",
    "SECTORLINE:Only LLAPP",
    "DISPLAY:Only LLAPP:LLN:TMS",
    "COORD:N052.00.00.000:W001.00.00.000",
    "COORD:N052.01.00.000:W001.00.00.000",
    "SECTORLINE:EDGE_B",
    "COORD:N053.16.00.000:W000.46.00.000",
    "COORD:N053.17.00.000:W000.46.00.000",
    "SECTOR:A1:0:100",
    "OWNER:MCR",
  ]);

  const lines = Object.values(parsed.borderLines);
  assert.equal(lines.length, 3);
  const withRule = lines.filter((l) => l.displaySectorLines.length > 0);
  assert.equal(withRule.length, 1);
  assert.deepEqual(withRule[0].displaySectorLines, [{ ownedVolume: "Only LLAPP", compareVolumes: ["LLN", "TMS"] }]);
});

test("an Only sectorline takes its id after every other, so the ids around it do not move", async () => {
  const parsed = await convert([
    "SECTORLINE:EDGE_A",
    "COORD:N051.16.00.000:W000.46.00.000",
    "SECTORLINE:Only LLAPP",
    "COORD:N052.00.00.000:W001.00.00.000",
    "COORD:N052.01.00.000:W001.00.00.000",
    "SECTORLINE:EDGE_B",
    "COORD:N053.16.00.000:W000.46.00.000",
    "SECTOR:A1:0:100",
    "OWNER:MCR",
    "BORDER:EDGE_B",
  ]);

  assert.deepEqual(Object.keys(parsed.borderLines).map(Number).sort((a, b) => a - b), [690, 691, 692]);
  assert.deepEqual(parsed.sectors["MCR"].volumes[0].definition, [691]);
  assert.equal(parsed.borderLines[692].lines.length, 2, "692 is the Only sectorline's ring");
});
