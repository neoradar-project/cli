import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

import { indexNavdataDb } from "../src/commands/index-navdata";

function makeNavdata(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-navdata-"));
  const file = path.join(dir, "open-navdata.db");
  const db = new Database(file);
  db.exec(`
    CREATE TABLE airports (id INTEGER PRIMARY KEY, ident TEXT, icao_code TEXT);
    CREATE TABLE runways (id INTEGER PRIMARY KEY, airport_ident TEXT, le_ident TEXT);
    INSERT INTO airports (ident, icao_code) VALUES ('EGLL', 'EGLL'), ('EGKK', 'EGKK');
    INSERT INTO runways (airport_ident, le_ident) VALUES ('EGLL', '27L'), ('EGLL', '27R');
  `);
  db.close();
  return file;
}

function plan(file: string, sql: string): string {
  const db = new Database(file, { readonly: true });
  try {
    const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[];
    return rows.map((row) => row.detail).join(" | ");
  } finally {
    db.close();
  }
}

test("indexNavdataDb makes the airport and runway lookups search an index, not scan the table", () => {
  const file = makeNavdata();
  assert.match(plan(file, "SELECT * FROM airports WHERE icao_code = 'EGLL'"), /SCAN/);
  assert.match(plan(file, "SELECT * FROM runways WHERE airport_ident = 'EGLL'"), /SCAN/);

  const result = indexNavdataDb(file);

  assert.deepEqual(result.created.sort(), ["idx_airports_icao_code", "idx_runways_airport_ident"]);
  assert.match(plan(file, "SELECT * FROM airports WHERE icao_code = 'EGLL'"), /SEARCH.*idx_airports_icao_code/);
  assert.match(plan(file, "SELECT * FROM runways WHERE airport_ident = 'EGLL'"), /SEARCH.*idx_runways_airport_ident/);
});

test("indexNavdataDb run again changes nothing and keeps the rows", () => {
  const file = makeNavdata();
  indexNavdataDb(file);

  const again = indexNavdataDb(file);

  assert.deepEqual(again.created, []);
  assert.equal(again.existing.length, 2);
  const db = new Database(file, { readonly: true });
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM runways").get() as { n: number }).n, 2);
  db.close();
});

test("indexNavdataDb refuses a database that is not open-navdata.db", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-navdata-"));
  const file = path.join(dir, "other.db");
  const db = new Database(file);
  db.exec("CREATE TABLE airports (id INTEGER PRIMARY KEY, name TEXT)");
  db.close();

  assert.throws(() => indexNavdataDb(file), /no airports\.icao_code/);
  assert.throws(() => indexNavdataDb(path.join(dir, "missing.db")), /not found/);
});
