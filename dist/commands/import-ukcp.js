"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UK_TRANSITION_LEVEL_TABLE = exports.UKCP_SEED_DUMP = void 0;
exports.readUkcpDependencies = readUkcpDependencies;
exports.dumpTable = dumpTable;
exports.readUkcpSeed = readUkcpSeed;
exports.sexagesimalDegrees = sexagesimalDegrees;
exports.slug = slug;
exports.importUkcp = importUkcp;
exports.importUkcpCommand = importUkcpCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const reference_data_1 = require("../helper/reference-data");
const reference_data_writer_1 = require("../helper/reference-data-writer");
const logger_1 = __importDefault(require("../helper/logger"));
const DEPENDENCY_FILES = { holds: "holds.json", navaids: "navaids.json", regions: "altimeter-setting-regions.json" };
exports.UKCP_SEED_DUMP = path_1.default.join("database", "schema", "mysql-schema.dump");
const LICENCE = "GPL-3.0; facts only, no code or text";
// The UK practice the API applies (MinStackCalculator): above 1013 hPa the transition altitude plus
// 1000 ft, 978 to 1013 plus 2000 ft, below 978 plus 3000 ft, with 1013 itself high or low per airfield.
exports.UK_TRANSITION_LEVEL_TABLE = {
    id: "uk",
    description: "The UK minimum stack level rule: the transition altitude plus 1000 ft above 1013 hPa, plus 2000 ft from 978 to 1013, plus 3000 ft below 978",
    bands: [
        { belowHpa: 978, aboveTransitionAltitudeFt: 3000 },
        { belowHpa: 1013, aboveTransitionAltitudeFt: 2000 },
        { aboveTransitionAltitudeFt: 1000 },
    ],
};
function readJson(file) {
    try {
        return JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch (error) {
        throw new Error(`${file} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
}
function readUkcpDependencies(dependenciesPath) {
    const listFile = path_1.default.join(dependenciesPath, "dependency-list.json");
    const updatedAt = {};
    if (fs_1.default.existsSync(listFile)) {
        for (const entry of readJson(listFile))
            updatedAt[entry.local_file] = entry.updated_at;
    }
    return {
        holds: readJson(path_1.default.join(dependenciesPath, DEPENDENCY_FILES.holds)),
        navaids: readJson(path_1.default.join(dependenciesPath, DEPENDENCY_FILES.navaids)),
        regions: readJson(path_1.default.join(dependenciesPath, DEPENDENCY_FILES.regions)),
        updatedAt,
        airfields: fs_1.default.existsSync(path_1.default.join(dependenciesPath, "airfields.json"))
            ? readJson(path_1.default.join(dependenciesPath, "airfields.json")).map((airfield) => airfield.identifier)
            : undefined,
    };
}
// One table of a mysqldump file as records by column name; NULL reads as null.
function dumpTable(dump, table) {
    const create = dump.indexOf(`CREATE TABLE \`${table}\` (`);
    if (create < 0)
        throw new Error(`the seed dump has no table ${table}`);
    const columns = [];
    for (const line of dump.slice(create, dump.indexOf(") ENGINE", create)).split(/\r?\n/).slice(1)) {
        const column = /^\s+`([^`]+)`/.exec(line);
        if (column)
            columns.push(column[1]);
    }
    const insert = dump.indexOf(`INSERT INTO \`${table}\` VALUES `);
    if (insert < 0)
        return [];
    const end = dump.indexOf("\n", insert);
    const text = dump.slice(insert + `INSERT INTO \`${table}\` VALUES `.length, end < 0 ? undefined : end);
    const rows = [];
    let i = 0;
    while (i < text.length) {
        if (text[i] !== "(") {
            i++;
            continue;
        }
        i++;
        const values = [];
        let current = "";
        let quoted = false;
        let wasQuoted = false;
        for (; i < text.length; i++) {
            const c = text[i];
            if (quoted) {
                if (c === "\\")
                    current += text[++i];
                else if (c === "'")
                    quoted = false;
                else
                    current += c;
                continue;
            }
            if (c === "'") {
                quoted = true;
                wasQuoted = true;
            }
            else if (c === "," || c === ")") {
                values.push(!wasQuoted && current === "NULL" ? null : current);
                current = "";
                wasQuoted = false;
                if (c === ")") {
                    i++;
                    break;
                }
            }
            else
                current += c;
        }
        if (values.length !== columns.length)
            throw new Error(`the seed dump's ${table} row ${rows.length + 1} has ${values.length} values for ${columns.length} columns`);
        rows.push(Object.fromEntries(columns.map((column, index) => [column, values[index]])));
    }
    return rows;
}
const required = (row, column, table) => {
    const value = row[column];
    if (value === null || value === undefined)
        throw new Error(`the seed dump's ${table} row ${row.id ?? "?"} has no ${column}`);
    return value;
};
function readUkcpSeed(apiPath) {
    const dumpFile = path_1.default.join(apiPath, exports.UKCP_SEED_DUMP);
    const dump = fs_1.default.readFileSync(dumpFile, "utf-8");
    const completed = /-- Dump completed on (.+)/.exec(dump);
    return {
        airfields: dumpTable(dump, "airfield").map((row) => ({
            id: required(row, "id", "airfield"),
            code: required(row, "code", "airfield"),
            transitionAltitude: Number(required(row, "transition_altitude", "airfield")),
            standardHigh: required(row, "standard_high", "airfield") === "1",
        })),
        mslCalculation: dumpTable(dump, "msl_calculation_airfields").map((row) => ({
            airfieldId: required(row, "airfield_id", "msl_calculation_airfields"),
            mslAirfieldId: required(row, "msl_airfield_id", "msl_calculation_airfields"),
        })),
        tmas: dumpTable(dump, "tma").map((row) => ({
            name: required(row, "name", "tma"),
            description: required(row, "description", "tma"),
            transitionAltitude: Number(required(row, "transition_altitude", "tma")),
            standardHigh: required(row, "standard_high", "tma") === "1",
            mslAirfieldId: required(row, "msl_airfield_id", "tma"),
        })),
        regions: dumpTable(dump, "altimeter_setting_region").map((row) => ({ id: required(row, "id", "altimeter_setting_region"), key: required(row, "key", "altimeter_setting_region") })),
        regionMembers: dumpTable(dump, "altimeter_setting_region_airfield").map((row) => ({
            regionId: required(row, "altimeter_setting_region_id", "altimeter_setting_region_airfield"),
            airfieldId: required(row, "airfield_id", "altimeter_setting_region_airfield"),
        })),
        dumpCompleted: completed ? completed[1].trim() : "",
    };
}
const SEXAGESIMAL = /^([NSEW])(\d{1,3})\.(\d{1,2})\.(\d{1,2}(?:\.\d+)?)$/;
// N050.59.06.000 as decimal degrees, rounded to 1e-9 degrees (far finer than the thousandth of a second written).
function sexagesimalDegrees(text) {
    const match = SEXAGESIMAL.exec(text.trim());
    if (!match)
        return null;
    const magnitude = Number(match[2]) + Number(match[3]) / 60 + Number(match[4]) / 3600;
    const signed = match[1] === "S" || match[1] === "W" ? -magnitude : magnitude;
    return Math.round(signed * 1e9) / 1e9;
}
function slug(text) {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
// Our own id per hold: its name, then its fix where two names agree, then a count.
function holdIds(holds) {
    const ids = new Map();
    const taken = new Set();
    for (const hold of holds) {
        const base = slug(hold.description) || slug(hold.fix);
        let id = base;
        if (taken.has(id))
            id = `${base}-${slug(hold.fix)}`;
        for (let n = 2; taken.has(id); n++)
            id = `${base}-${slug(hold.fix)}-${n}`;
        taken.add(id);
        ids.set(hold.id, id);
    }
    return ids;
}
const feet = (value) => ({ value, uom: "FT" });
const MSL_LEVEL = /^MSL(?:\+(\d+))?$/;
function convertHold(hold, navaid, ids, findings) {
    const where = `hold ${hold.id} (${hold.description})`;
    const lat = sexagesimalDegrees(navaid.latitude);
    const lon = sexagesimalDegrees(navaid.longitude);
    if (lat === null || lon === null) {
        findings.push(`${where}: navaid ${navaid.identifier} has a position that cannot be read (${navaid.latitude} ${navaid.longitude}); the hold is not imported`);
        return null;
    }
    if (hold.turn_direction !== "left" && hold.turn_direction !== "right") {
        findings.push(`${where}: turn direction "${hold.turn_direction}" is neither left nor right; the hold is not imported`);
        return null;
    }
    let outboundLeg;
    if (hold.outbound_leg_unit === "min" && hold.outbound_leg_value !== null)
        outboundLeg = { timeMin: hold.outbound_leg_value };
    else if (hold.outbound_leg_unit === "nm" && hold.outbound_leg_value !== null)
        outboundLeg = { distanceNm: hold.outbound_leg_value };
    else if (hold.outbound_leg_unit !== null || hold.outbound_leg_value !== null) {
        findings.push(`${where}: outbound leg ${hold.outbound_leg_value} ${hold.outbound_leg_unit} is not a time or a distance; written as the standard timing`);
    }
    const minimumLevels = [];
    const blockedLevels = [];
    for (const restriction of hold.restrictions) {
        if (restriction.type === "level-block" && Array.isArray(restriction.levels)) {
            blockedLevels.push(...restriction.levels.map(feet));
            continue;
        }
        const msl = restriction.type === "minimum-level" ? MSL_LEVEL.exec(restriction.level ?? "") : null;
        if (!msl || !restriction.target) {
            findings.push(`${where}: restriction ${JSON.stringify(restriction)} is not one the format carries; not imported`);
            continue;
        }
        const use = restriction.runway?.type ?? "any";
        if (restriction.runway && use !== "any" && use !== "arrival" && use !== "departure") {
            findings.push(`${where}: runway use "${use}" is not any, arrival or departure; not imported`);
            continue;
        }
        minimumLevels.push({
            rule: "transitionLevel",
            airport: restriction.target,
            plusLevels: msl[1] === undefined ? 0 : Number(msl[1]),
            floor: restriction.override === undefined ? undefined : feet(restriction.override),
            whenRunway: restriction.runway ? { designator: restriction.runway.designator, use: use } : undefined,
        });
    }
    const separatedHolds = hold.deemed_separated_holds.flatMap((separated) => {
        const other = ids.get(separated.hold_id);
        if (other === undefined) {
            findings.push(`${where}: deemed separated hold ${separated.hold_id} is no hold of the file; not imported`);
            return [];
        }
        return [{ hold: other, insertDistanceNm: separated.vsl_insert_distance }];
    });
    return {
        type: "Feature",
        id: ids.get(hold.id),
        geometry: { type: "Point", coordinates: [lon, lat] },
        properties: {
            fix: hold.fix,
            name: hold.description,
            published: /\(unpublished\)/i.test(hold.description) ? false : undefined,
            aircraft: /\bprop only\b/i.test(hold.description) ? "propeller" : undefined,
            inboundCourse: { value: hold.inbound_heading, reference: "magnetic" },
            turnDirection: hold.turn_direction,
            outboundLeg,
            lowerLimit: feet(hold.minimum_altitude),
            upperLimit: feet(hold.maximum_altitude),
            minimumLevels: minimumLevels.length > 0 ? minimumLevels : undefined,
            blockedLevels: blockedLevels.length > 0 ? blockedLevels : undefined,
            separatedHolds: separatedHolds.length > 0 ? separatedHolds : undefined,
        },
    };
}
const dayOf = (unixSeconds) => (unixSeconds === undefined ? undefined : new Date(unixSeconds * 1000).toISOString().slice(0, 10));
function dependencyVersion(dependencies, files) {
    const dated = files.filter((file) => dependencies.updatedAt[file] !== undefined).map((file) => `${file} updated ${dayOf(dependencies.updatedAt[file])}`);
    return dated.length > 0 ? dated.join(", ") : undefined;
}
function importHolds(dependencies, findings) {
    const navaids = new Map(dependencies.navaids.map((navaid) => [navaid.id, navaid]));
    const ids = holdIds(dependencies.holds);
    const features = [];
    for (const hold of dependencies.holds) {
        const navaid = navaids.get(hold.navaid_id);
        if (!navaid) {
            findings.push(`hold ${hold.id} (${hold.description}): navaid ${hold.navaid_id} is not in ${DEPENDENCY_FILES.navaids}; the hold is not imported`);
            continue;
        }
        if (navaid.identifier !== hold.fix) {
            findings.push(`hold ${hold.id} (${hold.description}): fix ${hold.fix} is placed at navaid ${navaid.identifier}'s position`);
        }
        const feature = convertHold(hold, navaid, ids, findings);
        if (feature)
            features.push(feature);
    }
    const used = new Set(dependencies.holds.map((hold) => hold.navaid_id));
    const unused = dependencies.navaids.filter((navaid) => !used.has(navaid.id)).map((navaid) => navaid.identifier);
    if (unused.length > 0)
        findings.push(`${DEPENDENCY_FILES.navaids}: ${unused.length} navaids carry no hold and are not imported: ${unused.join(", ")}`);
    return {
        $schema: reference_data_1.HOLDS_SCHEMA,
        type: "FeatureCollection",
        sources: [
            {
                name: "UK Controller Plugin dependency files holds.json and navaids.json",
                url: "https://ukcp.vatsim.uk/api/dependency",
                version: dependencyVersion(dependencies, [DEPENDENCY_FILES.holds, DEPENDENCY_FILES.navaids]),
                licence: LICENCE,
                notes: "Imported once by neoradar-cli import-ukcp. Each hold's description is its name, and its navaid's position its point. " +
                    "Levels are feet as the plugin holds them. MSL is the airport's transition level and MSL+n adds n thousand feet; an override is the rule's floor. " +
                    "A name saying (unpublished) gives published false, and Prop Only gives aircraft propeller.",
            },
        ],
        features,
    };
}
function importAltimetry(dependencies, seed, findings) {
    const codeById = new Map(seed.airfields.map((airfield) => [airfield.id, airfield.code]));
    const codeOf = (id, where) => {
        const code = codeById.get(id);
        if (code === undefined)
            findings.push(`${where}: airfield ${id} is not in the seed dump's airfield table; left out`);
        return code;
    };
    const lowestQnhOf = new Map();
    for (const row of seed.mslCalculation) {
        const airfield = codeOf(row.airfieldId, "msl_calculation_airfields");
        const from = codeOf(row.mslAirfieldId, "msl_calculation_airfields");
        if (airfield === undefined || from === undefined)
            continue;
        lowestQnhOf.set(airfield, [...(lowestQnhOf.get(airfield) ?? []), from]);
    }
    const airfields = seed.airfields.map((airfield) => {
        const from = lowestQnhOf.get(airfield.code);
        return {
            icao: airfield.code,
            transitionAltitudeFt: airfield.transitionAltitude,
            qnh1013IsHigh: airfield.standardHigh,
            transitionLevel: from === undefined ? undefined : { table: exports.UK_TRANSITION_LEVEL_TABLE.id, lowestQnhOf: from.length === 1 && from[0] === airfield.code ? undefined : from },
        };
    });
    if (dependencies.airfields !== undefined) {
        const seedCodes = new Set(seed.airfields.map((airfield) => airfield.code));
        const today = new Set(dependencies.airfields);
        const unknown = [...today].filter((code) => !seedCodes.has(code)).sort();
        const dropped = [...seedCodes].filter((code) => !today.has(code)).sort();
        if (unknown.length > 0) {
            findings.push(`airfields.json: ${unknown.length} airfields the plugin names today have no transition altitude in the seed data and are not imported: ${unknown.join(", ")}`);
        }
        if (dropped.length > 0) {
            findings.push(`airfields.json: ${dropped.length} airfields of the seed data are no longer in the plugin's airfields and are imported as the seed data states them: ${dropped.join(", ")}`);
        }
    }
    const withoutLevel = airfields.filter((airfield) => airfield.transitionLevel === undefined).length;
    if (withoutLevel > 0)
        findings.push(`airfields: ${withoutLevel} airfields have a transition altitude and no minimum stack level calculation in the seed data, so no transition level is worked out for them`);
    const tmas = seed.tmas.flatMap((tma) => {
        const from = codeOf(tma.mslAirfieldId, `tma ${tma.name}`);
        if (from === undefined)
            return [];
        return [
            {
                name: tma.name,
                description: tma.description,
                transitionAltitudeFt: tma.transitionAltitude,
                qnh1013IsHigh: tma.standardHigh,
                transitionLevel: { table: exports.UK_TRANSITION_LEVEL_TABLE.id, lowestQnhOf: [from] },
            },
        ];
    });
    const seedRegionByKey = new Map(seed.regions.map((region) => [region.key, region.id]));
    const regions = dependencies.regions.flatMap((region) => {
        const seedId = seedRegionByKey.get(region.key);
        const members = seed.regionMembers
            .filter((member) => member.regionId === seedId)
            .flatMap((member) => {
            const code = codeOf(member.airfieldId, `region ${region.name}`);
            return code === undefined ? [] : [code];
        });
        if (members.length === 0) {
            findings.push(`region ${region.name}: no member airfield in the seed data; not imported`);
            return [];
        }
        return [{ name: region.name, airfields: members, adjustmentHpa: region.adjustment }];
    });
    for (const region of seed.regions) {
        if (!dependencies.regions.some((known) => known.key === region.key))
            findings.push(`seed region ${region.key} is not in ${DEPENDENCY_FILES.regions}; not imported`);
    }
    return {
        $schema: reference_data_1.ALTIMETRY_SCHEMA,
        sources: [
            {
                name: "UK Controller API seed data, database/schema/mysql-schema.dump",
                url: "https://github.com/VATSIM-UK/uk-controller-api",
                version: seed.dumpCompleted ? `dump completed ${seed.dumpCompleted}` : undefined,
                licence: LICENCE,
                notes: "Imported once by neoradar-cli import-ukcp: each airfield's transition altitude, whether 1013 hPa counts as high, and the airfields whose lowest QNH sets its minimum stack level; " +
                    "the TMAs; the altimeter setting regions' members. The transition level table is the API's minimum stack level rule.",
            },
            {
                name: "UK Controller Plugin dependency file altimeter-setting-regions.json",
                url: "https://ukcp.vatsim.uk/api/dependency",
                version: dependencyVersion(dependencies, [DEPENDENCY_FILES.regions]),
                licence: LICENCE,
                notes: "The regions' names and adjustments.",
            },
        ],
        transitionLevels: [exports.UK_TRANSITION_LEVEL_TABLE],
        airfields,
        tmas,
        regions,
    };
}
function importUkcp(dependencies, seed) {
    const findings = [];
    const holds = importHolds(dependencies, findings);
    const altimetry = importAltimetry(dependencies, seed, findings);
    const problems = [...(0, reference_data_1.holdsProblems)(holds), ...(0, reference_data_1.altimetryProblems)(altimetry)];
    if (problems.length > 0)
        throw new Error(`the import would write data the convert refuses: ${problems.join("; ")}`);
    return { holds, altimetry, findings };
}
function importUkcpCommand(packageEnvironmentPath, dependenciesPath, apiPath, overwrite) {
    const existing = (0, reference_data_writer_1.existingReferenceFiles)(packageEnvironmentPath, [reference_data_1.HOLDS_FILENAME, reference_data_1.ALTIMETRY_FILENAME]);
    if (existing.length > 0 && !overwrite) {
        console.error(`data/${existing.join(" and data/")} already exist; the vAcc's copy is the master after an import. Pass --overwrite to replace them.`);
        process.exitCode = 1;
        return;
    }
    try {
        const result = importUkcp(readUkcpDependencies(dependenciesPath), readUkcpSeed(apiPath));
        for (const finding of result.findings) {
            logger_1.default.warn(`UK Controller Plugin import: ${finding}`);
        }
        const holdsFile = (0, reference_data_writer_1.writeReferenceFile)(packageEnvironmentPath, reference_data_1.HOLDS_FILENAME, result.holds);
        const altimetryFile = (0, reference_data_writer_1.writeReferenceFile)(packageEnvironmentPath, reference_data_1.ALTIMETRY_FILENAME, result.altimetry);
        console.log(`Wrote ${result.holds.features.length} holds to ${holdsFile}; ${result.altimetry.airfields?.length ?? 0} airfields, ${result.altimetry.tmas?.length ?? 0} TMAs and ` +
            `${result.altimetry.regions?.length ?? 0} regions to ${altimetryFile}; ${result.findings.length} findings in neoradar-cli.log.`);
    }
    catch (error) {
        console.error(`The UK Controller Plugin import failed and wrote nothing: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}
//# sourceMappingURL=import-ukcp.js.map