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

test("an Only sector still counts toward the order of the volumes after it", async () => {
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
  assert.equal(parsed.sectors["LLN"]?.volumes.length ?? 0, 0, "the Only blocks stay dropped");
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
  assert.deepEqual(parsed.sectors["MCR"].owners, ["TMS", "TCSE"], "the sector-level merged list is unchanged");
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
