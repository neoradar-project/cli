import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { EseHelper } from "../src/helper/ese-helper";
import { NseNavaid } from "../src/definitions/package-defs";

// An "Only ..." block is a handle of its own: its OWNER/BORDER/ARRAPT/COORD lines belong to it and
// never to the block before it. When the block was skipped they landed on the PREVIOUS sector, and
// in the UK file that refiled 35 volumes under the wrong sector: LFAPP CTA-7, owned by LFR, took
// "Only LLAPP"'s chain and was published as LLN's.

async function parse(lines: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-only-"));
  const file = path.join(dir, "test.ese");
  fs.writeFileSync(file, lines.join("\n"));
  try {
    return await EseHelper.parseEseContent(file, [] as NseNavaid[], false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("an Only sector keeps its own lines and does not overwrite the previous sector's owners", async () => {
  const parsed = await parse([
    "[AIRSPACE]",
    "SECTORLINE:LFCTA07",
    "COORD:N051.16.00.000:W000.46.00.000",
    "COORD:N051.17.00.000:W000.46.00.000",
    "COORD:N051.17.00.000:W000.45.00.000",
    "SECTOR:LFAPP CTA-7 (DB-45):0:4500",
    "OWNER:LFR:TCSW:TCS",
    "BORDER:LFCTA07",
    "ARRAPT:EGLF",
    "SECTOR:Only LLAPP:0:9500",
    "OWNER:LLN:LLS:LLF",
    "ARRAPT:EGLL",
    "",
  ]);

  assert.equal(parsed.sectors.length, 2, "the Only block is kept as a sector of its own");

  const handle = parsed.sectors[1];
  assert.equal(handle.name, "Only LLAPP");
  assert.deepEqual(handle.owners, ["LLN", "LLS", "LLF"]);
  assert.deepEqual(handle.arrApts, ["EGLL"]);
  assert.deepEqual(handle.borders, []);

  const cta7 = parsed.sectors[0];
  assert.equal(cta7.name, "LFAPP CTA-7 (DB-45)");
  assert.deepEqual(cta7.owners, ["LFR", "TCSW", "TCS"], "owners were taken from the skipped Only block");
  assert.deepEqual(cta7.arrApts, ["EGLF"], "arrApts were taken from the skipped Only block");
  // BORDER names are replaced by numeric ids during parsing; one entry, and it is LFCTA07's.
  assert.equal(cta7.borders.length, 1);
});

test("an Only sectorline keeps its own ring and does not extend the previous sectorline's", async () => {
  const parsed = await parse([
    "[AIRSPACE]",
    "SECTORLINE:LFCTA07",
    "COORD:N051.16.00.000:W000.46.00.000",
    "COORD:N051.17.00.000:W000.46.00.000",
    "COORD:N051.17.00.000:W000.45.00.000",
    "SECTORLINE:Only LLAPP",
    "COORD:N052.00.00.000:W001.00.00.000",
    "COORD:N052.01.00.000:W001.00.00.000",
    "",
  ]);

  assert.equal(parsed.sectorLines.length, 2, "the Only sectorline is kept as an edge of its own");
  assert.equal(parsed.sectorLines[0].points.length, 3, "the Only block's COORDs were appended to the real ring");
  assert.equal(parsed.sectorLines[1].points.length, 2);
});
