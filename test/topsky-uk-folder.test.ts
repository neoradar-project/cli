import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { parseAreas } from "../src/commands/converter/topsky/topsky-areas";
import { parseMsaw } from "../src/commands/converter/topsky/topsky-msaw";
import { parseTopSkyRadars } from "../src/commands/converter/topsky/topsky-radars";
// The whole UK topsky/ folder, when this machine has it. @sectorsrc is normally ABSENT in CI,
// which is the expected case rather than an error, so the test skips itself. Resolution is the
// documented order: the env var, then an upward scan for the defaultSubpath.
function findSectorSource(): string | null {
  const fromEnv = process.env.NEORADAR_SECTORSRC_DIR;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  let at = path.resolve(__dirname, "..");
  for (let up = 0; up < 6; up++) {
    const candidate = path.join(at, "Packages");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(at);
    if (parent === at) break;
    at = parent;
  }
  return null;
}

const SECTOR_SOURCE = findSectorSource();
const FOLDER = SECTOR_SOURCE ? path.join(SECTOR_SOURCE, "UK-Sector-File", "topsky") : null;
const HAVE_FOLDER = Boolean(FOLDER && fs.existsSync(FOLDER));

function read(name: string): string {
  return fs.readFileSync(path.join(FOLDER!, name), "utf8");
}

// An independent scan of the record lines: what the parser must find, counted without it. It reads
// a line as the lexer does (a comment opens at a line start or after whitespace; the keyword is
// case-insensitive; the first of ":" or "," separates trimmed fields) and counts a record only when
// its declared arity matches, which is what the parser needs to accept it. Geometry the parser can
// still drop (a self-crossing ring, an unreadable coordinate) is not scanned; the UK file has none,
// and the equality below would show it if it did.
function recordFields(raw: string): string[] {
  let text = raw.trim();
  for (let at = raw.indexOf("//"); at >= 0; at = raw.indexOf("//", at + 2)) {
    if (at === 0 || /\s/.test(raw[at - 1])) {
      text = raw.slice(0, at).trim();
      break;
    }
  }
  if (!text) return [];
  const colon = text.indexOf(":");
  const comma = text.indexOf(",");
  if (colon < 0 && comma < 0) return [text];
  const separator = colon >= 0 && (comma < 0 || colon < comma) ? ":" : ",";
  return text.split(separator).map((field) => field.trim());
}

function expectedMsawCounts(content: string): { polygons: number; circles: number; gridCells: number } {
  const expected = { polygons: 0, circles: 0, gridCells: 0 };
  for (const raw of content.split(/\r?\n/)) {
    const fields = recordFields(raw);
    if (fields.length === 0) continue;
    const keyword = fields[0].toUpperCase();
    if (keyword === "P") {
      const vertices = Number(fields[1]);
      if (vertices >= 3 && fields.length === 3 + vertices * 2) expected.polygons++;
    } else if (keyword === "C") {
      if (fields.length === 5) expected.circles++;
    } else if (keyword === "L") {
      const cells = Number(fields[5]);
      if (cells >= 1 && fields.length === 6 + cells) expected.gridCells += cells;
    }
  }
  return expected;
}

function assertMsawMatchesItsRecords(content: string): void {
  const expected = expectedMsawCounts(content);
  const result = parseMsaw("TopSkyMSAW.txt", content);

  assert.ok(expected.polygons > 0 && expected.circles > 0 && expected.gridCells > 0, "the scan finds every record kind");
  assert.equal(result.counts.polygons, expected.polygons);
  assert.equal(result.counts.circles, expected.circles);
  assert.equal(result.counts.gridCells, expected.gridCells);
  assert.equal(result.features.length, expected.polygons + expected.circles + expected.gridCells);
  assert.ok(
    result.features.some((feature) => feature.properties?.source === "floor"),
    "the whole-FIR floors are recognised as floors"
  );
}

test("the UK MSAW file yields one feature per polygon, circle and grid cell its records declare", { skip: !HAVE_FOLDER }, () => {
  assertMsawMatchesItsRecords(read("TopSkyMSAW.txt"));
});

test("the MSAW counts follow the file when records are added, commented out or blank", { skip: !HAVE_FOLDER }, () => {
  const original = read("TopSkyMSAW.txt");
  const record = "P:4:51.0:-1.0:51.0:-0.9:51.1:-0.9:51.1:-1.0:2500";
  const before = parseMsaw("TopSkyMSAW.txt", original).counts.polygons;

  const cases: Array<[string, string, number]> = [
    ["a valid polygon", record, 1],
    ["a commented-out polygon", `// ${record}`, 0],
    ["a polygon with a trailing comment", `${record} // a note`, 1],
    ["a blank line", "", 0],
    ["a lower-case record", record.toLowerCase(), 1],
  ];
  for (const [label, line, added] of cases) {
    const grown = `${original}\n${line}\n`;
    assert.equal(expectedMsawCounts(grown).polygons, expectedMsawCounts(original).polygons + added, `scan: ${label}`);
    assert.equal(parseMsaw("TopSkyMSAW.txt", grown).counts.polygons, before + added, `parser: ${label}`);
    assertMsawMatchesItsRecords(grown);
  }
});

test("the UK areas file yields its 342 areas, 320 of them on the AUP feed", { skip: !HAVE_FOLDER }, () => {
  const result = parseAreas("TopSkyAreas.txt", read("TopSkyAreas.txt"), "Europe/London");

  assert.equal(result.counts.areas, 342);
  assert.equal(result.counts.withAup, 320);
  assert.equal(result.features.length, 342);
  assert.ok(
    result.features.every((feature) => typeof feature.properties?.lowerFt === "number"),
    "every area carries a level band"
  );
  assert.ok(
    result.features.some((feature) => feature.properties?.name === "EGD064A"),
    "the worked example is in there"
  );
});

test("the UK schedules fold into Europe/London rather than needing the yearly edit", { skip: !HAVE_FOLDER }, () => {
  const result = parseAreas("TopSkyAreas.txt", read("TopSkyAreas.txt"), "Europe/London");

  assert.ok(result.counts.foldedSchedules > 0, "at least one activation folds");
  // The ones that stay are real: their author clamped a summer range to the end of the day, so
  // the local times genuinely differ by a minute and folding them would move an activation.
  assert.ok(
    result.counts.partialSchedules < result.counts.foldedSchedules,
    "most of them fold; the ones that do not are the author's own end-of-day clamps"
  );
});

test("the UK radars file yields its 22 stations", { skip: !HAVE_FOLDER }, () => {
  const result = parseTopSkyRadars("TopSkyRadars.txt", read("TopSkyRadars.txt"));

  assert.equal(result.parsed.length, 22);
  assert.ok(
    result.parsed.every((station) => station.rawVideo.positions.length > 0),
    "every station serves at least one login prefix"
  );
});
