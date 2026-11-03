import fs from "fs";
import Database from "better-sqlite3";

// The client looks an airport up by icao_code and its runways by airport_ident, once per airport per
// refresh; without these the lookups scan every row of the table.
const INDEXES: { name: string; table: string; column: string }[] = [
  { name: "idx_airports_icao_code", table: "airports", column: "icao_code" },
  { name: "idx_runways_airport_ident", table: "runways", column: "airport_ident" },
];

export interface IndexNavdataResult {
  created: string[];
  existing: string[];
}

/** Adds the lookup indexes open-navdata.db is read through. Safe to run again. */
export function indexNavdataDb(dbPath: string): IndexNavdataResult {
  if (!fs.existsSync(dbPath) || !fs.statSync(dbPath).isFile()) {
    throw new Error(`open-navdata.db not found: ${dbPath}`);
  }

  const db = new Database(dbPath);
  try {
    const result: IndexNavdataResult = { created: [], existing: [] };
    for (const index of INDEXES) {
      const columns = db.prepare(`PRAGMA table_info(${index.table})`).all() as { name: string }[];
      if (!columns.some((column) => column.name === index.column)) {
        throw new Error(`${dbPath} has no ${index.table}.${index.column}; it is not an open-navdata.db`);
      }
      const held = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(index.name);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index.name} ON ${index.table}(${index.column})`);
      (held ? result.existing : result.created).push(index.name);
    }
    return result;
  } finally {
    db.close();
  }
}

export function indexNavdataCommand(dbPath: string): void {
  const t0 = Date.now();
  const result = indexNavdataDb(dbPath);
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `Done in ${elapsed}s: ${result.created.length} index(es) created${result.created.length ? ` (${result.created.join(", ")})` : ""}, ${result.existing.length} already present`
  );
}
