"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SLIVER_HALF_WIDTH_M = exports.CAS_DATASET_SCHEMA = exports.CAS_DATASET_FILENAME = exports.CAS_SOURCE_FILENAME = void 0;
exports.readCasSource = readCasSource;
exports.casGroupsOf = casGroupsOf;
exports.buildCasDataset = buildCasDataset;
exports.prepareControlledAirspace = prepareControlledAirspace;
exports.writeControlledAirspace = writeControlledAirspace;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ajv_1 = __importDefault(require("ajv"));
const projection_1 = require("@turf/projection");
const sector_file_tools_1 = require("sector-file-tools");
const cas_schema_json_1 = __importDefault(require("../../definitions/cas.schema.json"));
const polygonize_1 = require("../../helper/polygonize");
const reference_data_1 = require("../../helper/reference-data");
const utils_1 = require("../../utils");
exports.CAS_SOURCE_FILENAME = "cas.json";
exports.CAS_DATASET_FILENAME = "cas.geojson";
exports.CAS_DATASET_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/cas.schema.json";
const validate = new ajv_1.default({ allErrors: true, strict: false }).compile(cas_schema_json_1.default);
function reasonOf(error) {
    const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
    if (error.keyword === "additionalProperties")
        return `${where ? `${where}/` : ""}${String(error.params.additionalProperty)}: not a key that may be set here`;
    return `${where || "document"}: ${error.message}`;
}
const label = `${reference_data_1.REFERENCE_DATA_FOLDER}/${exports.CAS_SOURCE_FILENAME}`;
// A face whose area over its perimeter is under this is a sliver between two near copies of one line; metres.
exports.SLIVER_HALF_WIDTH_M = 25;
const perimeter = (ring) => ring.slice(1).reduce((sum, point, index) => sum + Math.hypot(point[0] - ring[index][0], point[1] - ring[index][1]), 0);
const isSliver = (face) => (0, polygonize_1.signedArea)(face[0]) / perimeter(face[0]) < exports.SLIVER_HALF_WIDTH_M;
/** data/cas.json checked against its schema; undefined when there is none. Throws with the reason a file is refused. */
function readCasSource(packageEnvironmentPath) {
    const file = path_1.default.join(packageEnvironmentPath, reference_data_1.REFERENCE_DATA_FOLDER, exports.CAS_SOURCE_FILENAME);
    if (!fs_1.default.existsSync(file))
        return undefined;
    let document;
    try {
        document = JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch (error) {
        throw new Error(`${label} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!validate(document))
        throw new Error(`${label} is refused: ${(validate.errors ?? []).map(reasonOf).join("; ")}`);
    return document;
}
/** Each [ARTCC HIGH] and [ARTCC LOW] group as planar segments, by its name; a name in both sections takes both. */
function casGroupsOf(sct) {
    const groups = new Map();
    for (const geo of [...sct.artccHigh, ...sct.artccLow]) {
        const segments = groups.get(geo.id) ?? [];
        for (const segment of geo.segments) {
            const from = "position" in segment.start ? segment.start.position : segment.start;
            const to = "position" in segment.end ? segment.end.position : segment.end;
            segments.push([(0, projection_1.toMercator)([from.lonFloat, from.latFloat]), (0, projection_1.toMercator)([to.lonFloat, to.latFloat])]);
        }
        groups.set(geo.id, segments);
    }
    return groups;
}
const round = (point) => [Math.round(point[0] * 100) / 100, Math.round(point[1] * 100) / 100];
// A point well inside a ring for the log: the middle of the longest run of a horizontal line through its centre of area.
function pointInside(ring) {
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const crossings = [];
    for (let i = 0; i < ring.length - 1; i++) {
        const [a, b] = [ring[i], ring[i + 1]];
        if (a[1] > y !== b[1] > y)
            crossings.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    }
    crossings.sort((p, q) => p - q);
    let best = [(Math.min(...xs) + Math.max(...xs)) / 2, y];
    let width = -1;
    for (let i = 0; i + 1 < crossings.length; i += 2) {
        if (crossings[i + 1] - crossings[i] > width) {
            width = crossings[i + 1] - crossings[i];
            best = [(crossings[i] + crossings[i + 1]) / 2, y];
        }
    }
    const lon = (best[0] / 6378137) * (180 / Math.PI);
    const lat = (2 * Math.atan(Math.exp(best[1] / 6378137)) - Math.PI / 2) * (180 / Math.PI);
    return [Math.round(lat * 10000) / 10000, Math.round(lon * 10000) / 10000];
}
/**
 * The dataset of every volume the source names, in the source's order. Throws with every reason the
 * source is refused: a group the sector file does not draw, a point in no face, two volumes in one face,
 * several volumes with no point.
 */
function buildCasDataset(source, groups, sectorFileName) {
    const problems = [];
    const warnings = [];
    const features = [];
    for (const airspace of source.airspace) {
        const segments = groups.get(airspace.name);
        if (segments === undefined) {
            problems.push(`"${airspace.name}" is no [ARTCC HIGH] or [ARTCC LOW] group of ${sectorFileName}`);
            continue;
        }
        const enclosed = (0, polygonize_1.polygonize)(segments);
        const faces = enclosed.filter((face) => !isSliver(face)).sort((a, b) => (0, polygonize_1.signedArea)(a[0]) - (0, polygonize_1.signedArea)(b[0]));
        if (faces.length < enclosed.length) {
            warnings.push(`"${airspace.name}": ${enclosed.length - faces.length} sliver face(s) between near copies of one line are left out`);
        }
        if (faces.length === 0) {
            problems.push(`"${airspace.name}" encloses no face: its lines never close a ring`);
            continue;
        }
        const unpointed = airspace.volumes.filter((volume) => volume.at === undefined);
        if (unpointed.length > 0 && airspace.volumes.length > 1) {
            problems.push(`"${airspace.name}" has ${airspace.volumes.length} volumes and ${unpointed.length} without a point; each needs one`);
            continue;
        }
        // A volume with no point names no face, so it may stand only for a group that draws one.
        if (unpointed.length > 0 && faces.length > 1) {
            problems.push(`"${airspace.name}" draws ${faces.length} faces and its volume has no point; give it the point of the face it is`);
            continue;
        }
        const claimed = new Map();
        for (const volume of airspace.volumes) {
            const name = volume.part ?? airspace.name;
            const indices = volume.at === undefined
                ? faces.map((_, index) => index)
                : [faces.findIndex((face) => (0, polygonize_1.containsPoint)(face, (0, projection_1.toMercator)([volume.at[1], volume.at[0]])))];
            if (indices[0] === -1) {
                problems.push(`"${airspace.name}" ${name}: the point ${volume.at.join(", ")} lies in none of the group's ${faces.length} faces`);
                continue;
            }
            for (const index of indices) {
                const other = claimed.get(index);
                if (other !== undefined) {
                    problems.push(`"${airspace.name}": ${name} and ${other.part ?? airspace.name} are in one face`);
                    continue;
                }
                claimed.set(index, volume);
            }
        }
        faces.forEach((face, index) => {
            const volume = claimed.get(index);
            if (volume === undefined) {
                warnings.push(`"${airspace.name}": a face around ${pointInside(face[0]).join(", ")} has no volume and is left out`);
                return;
            }
            features.push({
                type: "Feature",
                geometry: { type: "Polygon", coordinates: face.map((ring) => ring.map(round)) },
                properties: {
                    name: volume.part ?? airspace.name,
                    airspace: airspace.name,
                    class: volume.class,
                    lower: volume.lower,
                    upper: volume.upper,
                    source: airspace.source,
                },
            });
        });
    }
    if (problems.length > 0)
        throw new Error(`${label} is refused: ${problems.join("; ")}`);
    return { dataset: { $schema: exports.CAS_DATASET_SCHEMA, type: "FeatureCollection", name: `controlled airspace from ${sectorFileName}`, features }, warnings };
}
/**
 * data/cas.json joined with the sector file under sector_files/; undefined when there is no data/cas.json.
 * Throws with the reason it is refused, before anything is written.
 */
function prepareControlledAirspace(packageEnvironmentPath) {
    const source = readCasSource(packageEnvironmentPath);
    if (source === undefined)
        return undefined;
    const sectorFiles = path_1.default.join(packageEnvironmentPath, "sector_files");
    const sctName = fs_1.default.existsSync(sectorFiles) ? (0, utils_1.fileFilesWithExtension)(sectorFiles, [".sct", ".sct2"])[0] : undefined;
    if (sctName === undefined)
        throw new Error(`${label} is refused: no .sct or .sct2 under sector_files/ to take its outlines from`);
    const sct = (0, sector_file_tools_1.parseSct)(fs_1.default.readFileSync(path_1.default.join(sectorFiles, sctName), "utf-8"));
    return buildCasDataset(source, casGroupsOf(sct), sctName);
}
function writeControlledAirspace(datasetsPath, conversion) {
    const file = path_1.default.join(datasetsPath, exports.CAS_DATASET_FILENAME);
    fs_1.default.writeFileSync(file, JSON.stringify(conversion.dataset));
    return file;
}
//# sourceMappingURL=cas.js.map