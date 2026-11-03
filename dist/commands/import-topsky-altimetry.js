"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOPSKY_AIRSPACE_FILE = void 0;
exports.importTopSkyAltimetry = importTopSkyAltimetry;
exports.importTopSkyAltimetryCommand = importTopSkyAltimetryCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const reference_data_1 = require("../helper/reference-data");
const reference_data_writer_1 = require("../helper/reference-data-writer");
const topsky_lexer_1 = require("./converter/topsky/topsky-lexer");
const topsky_coords_1 = require("./converter/topsky/topsky-coords");
const topsky_1 = require("./converter/topsky");
// The one-off import of a vAcc's TopSkyAirspace.txt QNHTL, TA_CIRCLE and TA_POLYGON lines into
// data/altimetry.json: each QNHTL line a transition level table and its airports the airfields that
// read it, each TA line an area, in file order, because TopSky takes the first line that matches.
exports.TOPSKY_AIRSPACE_FILE = "TopSkyAirspace.txt";
// TopSky writes a QNH as the METAR does: hPa, or inches of mercury times 100 (2992).
const INHG_HUNDREDTHS_FROM = 2000;
const HPA_PER_INHG = 33.8638866667;
const ICAO_OR_PREFIX = /^[A-Z0-9]{1,4}$/;
function importTopSkyAltimetry(file, content) {
    const warnings = [];
    const warnOn = (line, message) => {
        warnings.push(`${line.file}:${line.lineNumber}: ${message}`);
        (0, topsky_lexer_1.warn)(line, message);
    };
    const tables = [];
    const airfields = [];
    const areas = [];
    for (const line of (0, topsky_lexer_1.lex)(file, content)) {
        if (line.keyword === "QNHTL")
            readQnhtl(line, tables, airfields, warnOn);
        else if (line.keyword === "TA_CIRCLE")
            pushArea(readCircle(line, warnOn), areas);
        else if (line.keyword === "TA_POLYGON")
            pushArea(readPolygon(line, warnOn), areas);
    }
    if (tables.length === 0 && areas.length === 0)
        return { warnings };
    const document = {
        $schema: reference_data_1.ALTIMETRY_SCHEMA,
        sources: [
            {
                name: `TopSky plugin data file ${file}`,
                notes: "Imported once by neoradar-cli import-topsky-altimetry: each QNHTL line a transition level table, read by its airports in line order; each TA_CIRCLE and TA_POLYGON line an area, in file order. " +
                    "A QNH written in inches of mercury times 100 is converted to hPa unrounded.",
            },
        ],
        transitionLevels: tables.length > 0 ? tables : undefined,
        airfields: airfields.length > 0 ? airfields : undefined,
        areas: areas.length > 0 ? areas : undefined,
    };
    const problems = (0, reference_data_1.altimetryProblems)(document);
    if (problems.length > 0)
        throw new Error(`the import would write data the convert refuses: ${problems.join("; ")}`);
    return { document, warnings };
}
function pushArea(area, areas) {
    if (area)
        areas.push(area);
}
function hpaOf(value) {
    return value >= INHG_HUNDREDTHS_FROM ? (value / 100) * HPA_PER_INHG : value;
}
function readQnhtl(line, tables, airfields, warnOn) {
    if (line.fields.length !== 3) {
        warnOn(line, "QNHTL takes an airport list and a level list; line not imported");
        return;
    }
    const tokens = line.fields[2].split(",").map((token) => token.trim());
    if (tokens.length % 2 === 0) {
        warnOn(line, "the level list must end with a level after its last QNH; line not imported");
        return;
    }
    const bands = [];
    let inches;
    for (let i = 0; i < tokens.length; i += 2) {
        const level = tokens[i];
        if (!/^\d{1,3}$/.test(level)) {
            warnOn(line, `transition level "${level}" is not a flight level of one to three digits; line not imported`);
            return;
        }
        const band = { flightLevel: Number(level) };
        if (i + 1 < tokens.length) {
            const qnh = Number(tokens[i + 1]);
            if (!/^\d+$/.test(tokens[i + 1]) || qnh <= 0) {
                warnOn(line, `QNH "${tokens[i + 1]}" is not a whole number; line not imported`);
                return;
            }
            const inInches = qnh >= INHG_HUNDREDTHS_FROM;
            if (inches !== undefined && inches !== inInches) {
                warnOn(line, "the line mixes hPa and inches of mercury; line not imported");
                return;
            }
            inches = inInches;
            const previous = bands.length > 0 ? bands[bands.length - 1].belowHpa : undefined;
            const belowHpa = hpaOf(qnh);
            if (previous !== undefined && belowHpa <= previous) {
                warnOn(line, `QNH ${tokens[i + 1]} does not rise above the one before it; line not imported`);
                return;
            }
            band.belowHpa = belowHpa;
        }
        bands.push(band);
    }
    const id = `topsky-line-${line.lineNumber}`;
    const codes = line.fields[1].split(",").map((code) => code.trim().toUpperCase()).filter((code) => code !== "");
    let added = 0;
    for (const code of codes) {
        if (!ICAO_OR_PREFIX.test(code)) {
            warnOn(line, `"${code}" is neither an ICAO code nor one to three first letters of one; left out`);
            continue;
        }
        const earlier = airfields.find((entry) => code.startsWith(entry.icao));
        if (earlier) {
            warnOn(line, `${code} is never read, because the earlier entry ${earlier.icao} takes it first; left out`);
            continue;
        }
        airfields.push({ icao: code, transitionLevel: { table: id } });
        added++;
    }
    if (added === 0) {
        warnOn(line, "no airport of the line can read it; line not imported");
        return;
    }
    tables.push({ id, description: `QNHTL, ${line.file} line ${line.lineNumber}`, bands });
}
function transitionAltitudeOf(line, warnOn) {
    const text = line.fields[1] ?? "";
    if (!/^\d{1,5}$/.test(text)) {
        warnOn(line, `transition altitude "${text}" is not a whole number of feet from 0 to 99999; line not imported`);
        return null;
    }
    return Number(text);
}
function positionOf(line, latText, lonText, warnOn) {
    const point = (0, topsky_coords_1.parseLatLon)(latText, lonText);
    if (!point) {
        warnOn(line, `position "${latText}" "${lonText}" cannot be read; line not imported`);
        return null;
    }
    return [point.lon, point.lat];
}
function readCircle(line, warnOn) {
    if (line.fields.length !== 5) {
        warnOn(line, "TA_CIRCLE takes a transition altitude, a latitude, a longitude and a radius; line not imported");
        return null;
    }
    const transitionAltitudeFt = transitionAltitudeOf(line, warnOn);
    const center = positionOf(line, line.fields[2], line.fields[3], warnOn);
    const radiusNm = Number(line.fields[4]);
    if (transitionAltitudeFt === null || center === null)
        return null;
    if (!Number.isFinite(radiusNm) || radiusNm < 0.1 || radiusNm > 9999.9) {
        warnOn(line, `radius "${line.fields[4]}" is not 0.1 to 9999.9 nautical miles; line not imported`);
        return null;
    }
    return { transitionAltitudeFt, circle: { center, radiusNm } };
}
function readPolygon(line, warnOn) {
    const coordinates = line.fields.slice(2);
    if (coordinates.length < 6 || coordinates.length % 2 !== 0) {
        warnOn(line, "TA_POLYGON takes a transition altitude and at least three latitude and longitude pairs; line not imported");
        return null;
    }
    const transitionAltitudeFt = transitionAltitudeOf(line, warnOn);
    if (transitionAltitudeFt === null)
        return null;
    const polygon = [];
    for (let i = 0; i < coordinates.length; i += 2) {
        const position = positionOf(line, coordinates[i], coordinates[i + 1], warnOn);
        if (position === null)
            return null;
        polygon.push(position);
    }
    return { transitionAltitudeFt, polygon };
}
function importTopSkyAltimetryCommand(packageEnvironmentPath, overwrite) {
    if ((0, reference_data_writer_1.existingReferenceFiles)(packageEnvironmentPath, [reference_data_1.ALTIMETRY_FILENAME]).length > 0 && !overwrite) {
        console.error(`data/${reference_data_1.ALTIMETRY_FILENAME} already exists; the vAcc's copy is the master after an import. Pass --overwrite to replace it.`);
        process.exitCode = 1;
        return;
    }
    const source = path_1.default.join(packageEnvironmentPath, topsky_1.TOPSKY_FOLDER, exports.TOPSKY_AIRSPACE_FILE);
    if (!fs_1.default.existsSync(source)) {
        console.error(`${topsky_1.TOPSKY_FOLDER}/${exports.TOPSKY_AIRSPACE_FILE} is not there; nothing to import.`);
        process.exitCode = 1;
        return;
    }
    try {
        const result = importTopSkyAltimetry(exports.TOPSKY_AIRSPACE_FILE, fs_1.default.readFileSync(source, "utf-8"));
        if (!result.document) {
            console.error(`${exports.TOPSKY_AIRSPACE_FILE} has no QNHTL, TA_CIRCLE or TA_POLYGON line that could be read; nothing written. ${result.warnings.length} warnings in neoradar-cli.log.`);
            process.exitCode = 1;
            return;
        }
        const written = (0, reference_data_writer_1.writeReferenceFile)(packageEnvironmentPath, reference_data_1.ALTIMETRY_FILENAME, result.document);
        console.log(`Wrote ${result.document.transitionLevels?.length ?? 0} transition level tables, ${result.document.airfields?.length ?? 0} airfields and ` +
            `${result.document.areas?.length ?? 0} areas to ${written}; ${result.warnings.length} warnings in neoradar-cli.log.`);
    }
    catch (error) {
        console.error(`The TopSky altimetry import failed and wrote nothing: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}
//# sourceMappingURL=import-topsky-altimetry.js.map