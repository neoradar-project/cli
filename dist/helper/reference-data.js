"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALTIMETRY_SCHEMA = exports.HOLDS_SCHEMA = exports.ALTIMETRY_FILENAME = exports.HOLDS_FILENAME = exports.REFERENCE_DATA_FOLDER = void 0;
exports.airfieldEntryFor = airfieldEntryFor;
exports.altimetryProblems = altimetryProblems;
exports.holdsProblems = holdsProblems;
exports.holdsWarnings = holdsWarnings;
exports.readReferenceData = readReferenceData;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ajv_1 = __importDefault(require("ajv"));
const holds_schema_json_1 = __importDefault(require("../definitions/holds.schema.json"));
const altimetry_schema_json_1 = __importDefault(require("../definitions/altimetry.schema.json"));
// The vAcc's reference data sits in data/ beside topsky/ in the package environment, never in package/.
exports.REFERENCE_DATA_FOLDER = "data";
exports.HOLDS_FILENAME = "holds.geojson";
exports.ALTIMETRY_FILENAME = "altimetry.json";
exports.HOLDS_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/data/holds.schema.json";
exports.ALTIMETRY_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/data/altimetry.schema.json";
const ajv = new ajv_1.default({ allErrors: true, strict: false });
const validateHolds = ajv.compile(holds_schema_json_1.default);
const validateAltimetry = ajv.compile(altimetry_schema_json_1.default);
function reasonOf(error) {
    const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
    if (error.keyword === "additionalProperties") {
        const key = String(error.params.additionalProperty);
        return `${where ? `${where}/` : ""}${key}: not a key that may be set here`;
    }
    return `${where || "document"}: ${error.message}`;
}
function readChecked(file, label, validate) {
    let document;
    try {
        document = JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch (error) {
        throw new Error(`${label} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!validate(document)) {
        throw new Error(`${label} is refused: ${(validate.errors ?? []).map(reasonOf).join("; ")}`);
    }
    return document;
}
function duplicates(values) {
    const seen = new Set();
    const repeated = new Set();
    for (const value of values) {
        if (seen.has(value))
            repeated.add(value);
        seen.add(value);
    }
    return [...repeated];
}
// The entry an airfield reads: the first in file order whose icao is its code or a start of it.
function airfieldEntryFor(airfields, icao) {
    return airfields.find((entry) => icao.startsWith(entry.icao));
}
// The cross-references the schema cannot express. Each problem is a reason the file is refused.
function altimetryProblems(document) {
    const problems = [];
    const tables = document.transitionLevels ?? [];
    const airfields = document.airfields ?? [];
    for (const id of duplicates(tables.map((table) => table.id)))
        problems.push(`transitionLevels: "${id}" is named twice`);
    for (const table of tables) {
        table.bands.forEach((band, index) => {
            const last = index === table.bands.length - 1;
            if (!last && band.belowHpa === undefined)
                problems.push(`transitionLevels/${table.id}/bands/${index}: only the last band may leave out belowHpa`);
            if (last && band.belowHpa !== undefined)
                problems.push(`transitionLevels/${table.id}/bands/${index}: the last band holds every higher QNH and takes no belowHpa`);
            const previous = index > 0 ? table.bands[index - 1].belowHpa : undefined;
            if (band.belowHpa !== undefined && previous !== undefined && band.belowHpa <= previous) {
                problems.push(`transitionLevels/${table.id}/bands/${index}: belowHpa ${band.belowHpa} does not rise above ${previous}`);
            }
        });
    }
    const tableById = new Map(tables.map((table) => [table.id, table]));
    const addsToTheAltitude = (id) => (tableById.get(id)?.bands ?? []).some((band) => band.aboveTransitionAltitudeFt !== undefined);
    const checkRule = (where, tableId, transitionAltitudeFt) => {
        if (tableId === undefined)
            return;
        if (!tableById.has(tableId))
            problems.push(`${where}/transitionLevel/table: "${tableId}" names no table of transitionLevels`);
        else if (transitionAltitudeFt === undefined && addsToTheAltitude(tableId)) {
            problems.push(`${where}: table "${tableId}" adds to the transition altitude, and none is written`);
        }
    };
    for (const icao of duplicates(airfields.map((airfield) => airfield.icao)))
        problems.push(`airfields: "${icao}" is written twice`);
    airfields.forEach((airfield, index) => {
        const earlier = airfields.slice(0, index).find((entry) => entry.icao !== airfield.icao && airfield.icao.startsWith(entry.icao));
        if (earlier)
            problems.push(`airfields/${airfield.icao}: never read, because the earlier entry "${earlier.icao}" takes every airfield it names`);
        checkRule(`airfields/${airfield.icao}`, airfield.transitionLevel?.table, airfield.transitionAltitudeFt);
    });
    const tmas = document.tmas ?? [];
    for (const name of duplicates(tmas.map((tma) => tma.name)))
        problems.push(`tmas: "${name}" is written twice`);
    for (const tma of tmas)
        checkRule(`tmas/${tma.name}`, tma.transitionLevel.table, tma.transitionAltitudeFt);
    for (const name of duplicates((document.regions ?? []).map((region) => region.name)))
        problems.push(`regions: "${name}" is written twice`);
    return problems;
}
// The cross-references the schema cannot express. Each problem is a reason the file is refused.
function holdsProblems(document) {
    const problems = [];
    const ids = document.features.map((feature) => feature.id);
    for (const id of duplicates(ids))
        problems.push(`features: hold id "${id}" is used twice`);
    const known = new Set(ids);
    for (const feature of document.features) {
        for (const separated of feature.properties.separatedHolds ?? []) {
            if (separated.hold === feature.id)
                problems.push(`${feature.id}/separatedHolds: names the hold itself`);
            else if (!known.has(separated.hold))
                problems.push(`${feature.id}/separatedHolds: "${separated.hold}" names no hold of the file`);
        }
    }
    return problems;
}
const feetOf = (level) => (level.uom === "FL" ? level.value * 100 : level.value);
// Findings carried rather than refused: the facts may be the source's, and the author decides.
function holdsWarnings(document, altimetry) {
    const warnings = [];
    const airfields = altimetry?.airfields ?? [];
    for (const feature of document.features) {
        const { lowerLimit, upperLimit, minimumLevels } = feature.properties;
        if (feetOf(lowerLimit) > feetOf(upperLimit)) {
            warnings.push(`${feature.id}: lowerLimit ${lowerLimit.value} ${lowerLimit.uom} is above upperLimit ${upperLimit.value} ${upperLimit.uom}`);
        }
        for (const rule of minimumLevels ?? []) {
            if (airfieldEntryFor(airfields, rule.airport)?.transitionLevel === undefined) {
                warnings.push(`${feature.id}/minimumLevels: no transition level is worked out for ${rule.airport} in ${exports.REFERENCE_DATA_FOLDER}/${exports.ALTIMETRY_FILENAME}, so the rule refuses only below its floor`);
            }
        }
    }
    return warnings;
}
// The data/ folder as the server reads it. A file that cannot be read, is not JSON, fails its schema or
// breaks a cross-reference throws with the reason; no file means no entry.
function readReferenceData(packageEnvironmentPath) {
    const folder = path_1.default.join(packageEnvironmentPath, exports.REFERENCE_DATA_FOLDER);
    const holdsFile = path_1.default.join(folder, exports.HOLDS_FILENAME);
    const altimetryFile = path_1.default.join(folder, exports.ALTIMETRY_FILENAME);
    const holdsLabel = `${exports.REFERENCE_DATA_FOLDER}/${exports.HOLDS_FILENAME}`;
    const altimetryLabel = `${exports.REFERENCE_DATA_FOLDER}/${exports.ALTIMETRY_FILENAME}`;
    const result = { warnings: [] };
    let altimetry;
    if (fs_1.default.existsSync(altimetryFile)) {
        altimetry = readChecked(altimetryFile, altimetryLabel, validateAltimetry);
        const problems = altimetryProblems(altimetry);
        if (problems.length > 0)
            throw new Error(`${altimetryLabel} is refused: ${problems.join("; ")}`);
        const { $schema: _editorHint, ...served } = altimetry;
        result.altimetry = JSON.stringify(served);
    }
    if (fs_1.default.existsSync(holdsFile)) {
        const holds = readChecked(holdsFile, holdsLabel, validateHolds);
        const problems = holdsProblems(holds);
        if (problems.length > 0)
            throw new Error(`${holdsLabel} is refused: ${problems.join("; ")}`);
        result.warnings.push(...holdsWarnings(holds, altimetry).map((message) => ({ file: holdsLabel, message })));
        const { $schema: _editorHint, ...served } = holds;
        result.holds = JSON.stringify(served);
    }
    return result;
}
//# sourceMappingURL=reference-data.js.map