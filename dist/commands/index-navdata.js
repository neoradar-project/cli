"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.indexNavdataDb = indexNavdataDb;
exports.indexNavdataCommand = indexNavdataCommand;
const fs_1 = __importDefault(require("fs"));
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
// The client looks an airport up by icao_code and its runways by airport_ident, once per airport per
// refresh; without these the lookups scan every row of the table.
const INDEXES = [
    { name: "idx_airports_icao_code", table: "airports", column: "icao_code" },
    { name: "idx_runways_airport_ident", table: "runways", column: "airport_ident" },
];
/** Adds the lookup indexes open-navdata.db is read through. Safe to run again. */
function indexNavdataDb(dbPath) {
    if (!fs_1.default.existsSync(dbPath) || !fs_1.default.statSync(dbPath).isFile()) {
        throw new Error(`open-navdata.db not found: ${dbPath}`);
    }
    const db = new better_sqlite3_1.default(dbPath);
    try {
        const result = { created: [], existing: [] };
        for (const index of INDEXES) {
            const columns = db.prepare(`PRAGMA table_info(${index.table})`).all();
            if (!columns.some((column) => column.name === index.column)) {
                throw new Error(`${dbPath} has no ${index.table}.${index.column}; it is not an open-navdata.db`);
            }
            const held = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(index.name);
            db.exec(`CREATE INDEX IF NOT EXISTS ${index.name} ON ${index.table}(${index.column})`);
            (held ? result.existing : result.created).push(index.name);
        }
        return result;
    }
    finally {
        db.close();
    }
}
function indexNavdataCommand(dbPath) {
    const t0 = Date.now();
    const result = indexNavdataDb(dbPath);
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`Done in ${elapsed}s: ${result.created.length} index(es) created${result.created.length ? ` (${result.created.join(", ")})` : ""}, ${result.existing.length} already present`);
}
//# sourceMappingURL=index-navdata.js.map