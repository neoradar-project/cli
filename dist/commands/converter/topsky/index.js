"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOPSKY_STAGES = exports.TOPSKY_FOLDER = void 0;
exports.defaultTimezone = defaultTimezone;
exports.runTopSkyPipeline = runTopSkyPipeline;
exports.topSkyOutputNames = topSkyOutputNames;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const radars_1 = require("../../../helper/radars");
const logger_1 = require("../../../helper/logger");
const topsky_areas_1 = require("./topsky-areas");
const topsky_msaw_1 = require("./topsky-msaw");
const topsky_maps_1 = require("./topsky-maps");
const topsky_names_1 = require("./topsky-names");
const topsky_includes_1 = require("./topsky-includes");
const topsky_map_links_1 = require("./topsky-map-links");
const topsky_sector_layers_1 = require("./topsky-sector-layers");
const layer_file_1 = require("../../../helper/layer-file");
const topsky_radars_1 = require("./topsky-radars");
const topsky_settings_1 = require("./topsky-settings");
const topsky_symbols_1 = require("./topsky-symbols");
exports.TOPSKY_FOLDER = "topsky";
// The pipeline stages, which are also the values --only takes.
exports.TOPSKY_STAGES = ["maps", "msaw", "areas", "radars"];
// A manual activation override file makes the plugin warn its user of a non-standard setup, so a
// package build that merged one silently would ship a picture no other controller sees. The same
// refusal posture assertNoLicensedArtifacts takes.
const REFUSED_FILE = "topskyareasmanualact.txt";
// The settings files, in the order the plugin loads them. The maps stage reads its colours from
// them and the areas stage its AUP URL; they are no stage of their own.
const SETTINGS_FILES = ["topskysettings.txt", "topskysettingslocal.txt"];
// Files the pipeline knows. Anything else in the folder is warned about once and left alone; the
// ones mapped to null write no dataset of their own.
const KNOWN_FILES = {
    "topskymaps.txt": "maps",
    "topskymapslocal.txt": "maps",
    "topskymsaw.txt": "msaw",
    "topskyareas.txt": "areas",
    "topskyradars.txt": "radars",
    "topskyairspace.txt": null,
    "topskysettings.txt": null,
    "topskysettingslocal.txt": null,
    "topskysymbols.txt": null,
};
// TopSky files the pipeline recognises and does not convert, each with what the author is told
// in place of a dataset.
const NOT_CONVERTED_FILES = {
    "topskystca.txt": "NeoRadar does not read it. The client generates the STCA approach regions from the runway ends policy.json runwayMonitoring resolves: safetyNets.stca.finalApproach turns on a corridor behind every monitored landing end with system-wide values, .parallel names the runway pairs worked at the same time, and a no transgression zone is a zones.geojson zone carrying the tag its pair's ntzZoneTag names",
};
function defaultTimezone() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    }
    catch {
        return "UTC";
    }
}
function wants(options, stage) {
    return !options.only || options.only.includes(stage);
}
function addCounts(into, from) {
    for (const [key, count] of Object.entries(from))
        into[key] = (into[key] ?? 0) + count;
}
// "LINE 3523, ACTIVE 1647, ...", the most used first.
function countList(counts) {
    return Object.entries(counts)
        .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
        .map(([key, count]) => `${key} ${count}`)
        .join(", ");
}
function write(filePath, body) {
    fs_1.default.mkdirSync(path_1.default.dirname(filePath), { recursive: true });
    fs_1.default.writeFileSync(filePath, JSON.stringify(body, null, 2) + "\n", "utf8");
    return filePath;
}
function readRadars(datasetsPath) {
    const filePath = path_1.default.join(datasetsPath, radars_1.RADARS_DATASET_FILE);
    if (!fs_1.default.existsSync(filePath))
        return null;
    try {
        return JSON.parse(fs_1.default.readFileSync(filePath, "utf8"));
    }
    catch (error) {
        (0, logger_1.logTopSkyParsingWarning)(radars_1.RADARS_DATASET_FILE, 0, "", `existing radars.json cannot be read (${error instanceof Error ? error.message : "unknown error"}), so no raw video was merged`);
        return null;
    }
}
function areaSourcesOf(settings) {
    return settings.aupUrl ? { aupUrl: settings.aupUrl } : {};
}
// The vAcc's drawings of TopSky's own symbol types, which a map's SYMBOL line may name.
const SYMBOLS_FILE = "topskysymbols.txt";
function readTopSkySymbols(folder, entries) {
    const entry = entries.find((candidate) => candidate.toLowerCase() === SYMBOLS_FILE);
    return entry ? (0, topsky_symbols_1.parseTopSkySymbols)(entry, fs_1.default.readFileSync(path_1.default.join(folder, entry), "utf8")) : {};
}
// Both settings files when present, the local one last so it overrides.
function readSettings(folder, entries) {
    const settings = (0, topsky_settings_1.emptySettings)();
    for (const name of SETTINGS_FILES) {
        const entry = entries.find((candidate) => candidate.toLowerCase() === name);
        if (entry)
            (0, topsky_settings_1.parseSettings)(entry, fs_1.default.readFileSync(path_1.default.join(folder, entry), "utf8"), settings);
    }
    return settings;
}
/**
 * The one TopSky pipeline. `topsky-convert` runs it alone and `convert` runs it as part of the
 * normal package build, after the ESE step (which writes radars.json the raw video merges onto)
 * and before the indexer (which picks the new datasets up as map layers).
 *
 * Dispatch is by file NAME, because the folder now holds more than maps: the old command read
 * every .txt as a maps file and would write nothing useful from an MSAW or areas file.
 */
async function runTopSkyPipeline(packageEnvironmentPath, options) {
    const spinner = options.spinner;
    const folder = path_1.default.join(packageEnvironmentPath, exports.TOPSKY_FOLDER);
    const datasetsPath = path_1.default.join(packageEnvironmentPath, "package", "datasets");
    const result = { ran: false, refused: false, files: [], written: [], warnings: 0 };
    if (!fs_1.default.existsSync(folder)) {
        spinner?.info(`No ${exports.TOPSKY_FOLDER}/ folder, skipping the TopSky data pipeline.`);
        return result;
    }
    const before = logger_1.topSkyParsingErrorCount;
    const entries = fs_1.default
        .readdirSync(folder)
        .filter((entry) => fs_1.default.statSync(path_1.default.join(folder, entry)).isFile());
    const refused = entries.find((entry) => entry.toLowerCase() === REFUSED_FILE);
    if (refused) {
        spinner?.fail(`${exports.TOPSKY_FOLDER}/${refused} is a manual activation override; the package build does not merge one. Remove it and fold the change into TopSkyAreas.txt.`);
        result.refused = true;
        return result;
    }
    result.ran = true;
    const mapsFiles = [];
    const mapsSummary = {
        parsed: 0,
        folders: 0,
        refused: 0,
        refusedFolders: 0,
        refusedMaps: 0,
        lines: {},
        colours: { colordef: 0, settings: 0, pluginDefault: 0, unknown: 0 },
    };
    const settings = wants(options, "maps") || wants(options, "areas") ? readSettings(folder, entries) : (0, topsky_settings_1.emptySettings)();
    let radarSection = null;
    const radarsDataset = readRadars(datasetsPath);
    // A map position written as a name is looked up in the sector-file datasets already written.
    const names = (0, topsky_names_1.positionNamesFrom)(datasetsPath);
    const sectorItems = (0, topsky_includes_1.sectorItemsFrom)(datasetsPath);
    const topSkySymbols = wants(options, "maps") ? readTopSkySymbols(folder, entries) : {};
    for (const entry of entries) {
        const lower = entry.toLowerCase();
        if (lower in NOT_CONVERTED_FILES) {
            // A file-level finding has no line, so it logs line 0 as readRadars does.
            (0, logger_1.logTopSkyParsingWarning)(entry, 0, "", `skipped: ${NOT_CONVERTED_FILES[lower]}`);
            spinner?.warn(`${entry} skipped: ${NOT_CONVERTED_FILES[lower]}.`);
            result.files.push({ file: entry, stage: "skipped", parsed: 0, written: 0 });
            continue;
        }
        if (!(lower in KNOWN_FILES)) {
            if (lower.endsWith(".txt")) {
                spinner?.warn(`Unknown TopSky file ${entry}, skipped. Known: ${Object.keys(KNOWN_FILES).join(", ")}`);
            }
            result.files.push({ file: entry, stage: "skipped", parsed: 0, written: 0 });
            continue;
        }
        const stage = KNOWN_FILES[lower];
        if (stage === null) {
            // No dataset of their own: TopSkyAirspace.txt's QNHTL and APPLINE belong to other plans,
            // and the settings files are read by readSettings for the maps stage's colours.
            result.files.push({ file: entry, stage: "skipped", parsed: 0, written: 0 });
            continue;
        }
        if (!wants(options, stage)) {
            result.files.push({ file: entry, stage: "skipped", parsed: 0, written: 0 });
            continue;
        }
        const content = fs_1.default.readFileSync(path_1.default.join(folder, entry), "utf8");
        switch (stage) {
            case "maps": {
                const parsed = (0, topsky_maps_1.parseMaps)(entry, content, settings, names, { timezone: options.timezone, positions: options.positions }, sectorItems, topSkySymbols);
                mapsFiles.push({ file: entry, version: (0, topsky_maps_1.versionOf)(content), maps: parsed.maps, symbols: parsed.symbols, overrides: parsed.overrides });
                mapsSummary.parsed += parsed.maps.length;
                mapsSummary.refused += parsed.refused;
                addCounts(mapsSummary.lines, parsed.lines);
                for (const source of Object.keys(parsed.colours)) {
                    mapsSummary.colours[source] += parsed.colours[source];
                }
                result.maps = mapsSummary;
                result.files.push({ file: entry, stage, parsed: parsed.maps.length, written: 0 });
                break;
            }
            case "msaw": {
                const parsed = (0, topsky_msaw_1.parseMsaw)(entry, content);
                const filePath = write(path_1.default.join(datasetsPath, topsky_msaw_1.MSAW_DATASET_FILE), (0, topsky_msaw_1.buildMsawDataset)(parsed));
                result.written.push(filePath);
                result.files.push({ file: entry, stage, parsed: parsed.features.length, written: parsed.features.length });
                spinner?.info(`MSAW: ${parsed.counts.polygons} polygons, ${parsed.counts.circles} circles, ${parsed.counts.wedges} sectors, ${parsed.counts.boxes} boxes, ${parsed.counts.gridCells} grid cells.`);
                break;
            }
            case "areas": {
                const parsed = (0, topsky_areas_1.parseAreas)(entry, content, options.timezone, settings.areasPreActiveS, settings);
                const filePath = write(path_1.default.join(datasetsPath, topsky_areas_1.AREAS_DATASET_FILE), (0, topsky_areas_1.buildAreasDataset)(parsed, entry));
                result.written.push(filePath);
                result.files.push({ file: entry, stage, parsed: parsed.counts.areas, written: parsed.counts.areas });
                result.areaSources = areaSourcesOf(settings);
                spinner?.info(`Areas: ${parsed.counts.areas} areas, ${parsed.counts.circles} circles, ${parsed.counts.withAup} on the AUP feed, ${parsed.counts.withSchedules} scheduled, ${parsed.counts.foldedSchedules} schedules folded into ${options.timezone}, ${parsed.counts.partialSchedules} left as UTC.`);
                break;
            }
            case "radars": {
                const parsed = (0, topsky_radars_1.parseTopSkyRadars)(entry, content);
                if (!radarsDataset) {
                    spinner?.warn(`${entry} carries ${parsed.parsed.length} stations but there is no datasets/radars.json to merge them onto; run the ESE conversion first.`);
                    result.files.push({ file: entry, stage, parsed: parsed.parsed.length, written: 0 });
                    break;
                }
                radarSection = radarsDataset;
                const merged = (0, topsky_radars_1.mergeRawVideo)(radarSection, parsed);
                spinner?.info(`Radars: ${merged.matchedByName} matched by name, ${merged.matchedByLocation} by location, ${merged.added} added, ${merged.terrainLinesDropped} terrain lines dropped (the ESE HOLE polygons already mask coverage).`);
                result.files.push({ file: entry, stage, parsed: parsed.parsed.length, written: merged.matchedByName + merged.matchedByLocation + merged.added });
                break;
            }
        }
    }
    if (radarSection) {
        const filePath = write(path_1.default.join(datasetsPath, radars_1.RADARS_DATASET_FILE), (0, radars_1.buildRadarsDataset)(radarSection));
        result.written.push(filePath);
    }
    if (mapsFiles.some((file) => file.maps.length > 0 || (file.overrides?.length ?? 0) > 0)) {
        const built = (0, topsky_maps_1.buildMapLayers)(mapsFiles);
        const sectorLayers = new topsky_sector_layers_1.SectorLayers(datasetsPath);
        (0, topsky_map_links_1.linkMapItems)(built, sectorLayers, mapsFiles.flatMap((file) => file.overrides ?? []), (0, topsky_map_links_1.judgedOrder)(datasetsPath, built.layers));
        for (const layer of built.layers) {
            const filePath = path_1.default.join(datasetsPath, layer_file_1.MAPS_FOLDER, `${layer.slug}.geojson`);
            (0, layer_file_1.writeLayerFile)(filePath, {
                name: layer.name,
                origin: { kind: "topsky-maps", file: layer.file, ...(layer.version ? { version: layer.version } : {}) },
                ...(Object.keys(layer.symbols).length > 0 ? { symbols: layer.symbols } : {}),
                items: layer.items,
            }, layer.features);
            result.written.push(filePath);
        }
        result.written.push(...sectorLayers.write());
        mapsSummary.folders = built.layers.length;
        mapsSummary.refusedFolders = built.refusedFolders.length;
        mapsSummary.refusedMaps = built.refusedMaps.length;
        spinner?.info(`Maps: ${mapsSummary.parsed} maps merged into ${mapsSummary.folders} layers under ${layer_file_1.MAPS_FOLDER}/; ${mapsSummary.refusedFolders} folders refused for sharing a file name, ${mapsSummary.refusedMaps} maps for sharing a uuid.`);
    }
    if (result.maps) {
        const colours = mapsSummary.colours;
        spinner?.info(`Map colours: ${colours.colordef} by COLORDEF, ${colours.settings} from the settings files, ${colours.pluginDefault} plugin defaults, ${colours.unknown} unknown. Maps refused for having no FOLDER and no ACTIVE line: ${mapsSummary.refused}.`);
        spinner?.info(`Map lines read: ${countList(mapsSummary.lines)}.`);
    }
    result.warnings = logger_1.topSkyParsingErrorCount - before;
    return result;
}
// The dataset files a run may overwrite, named in convert's confirmation text so the contract for
// what it touches stays complete.
function topSkyOutputNames() {
    return [
        `datasets/${topsky_msaw_1.MSAW_DATASET_FILE}`,
        `datasets/${topsky_areas_1.AREAS_DATASET_FILE}`,
        `the rawVideo blocks in datasets/${radars_1.RADARS_DATASET_FILE}`,
        `one datasets/${layer_file_1.MAPS_FOLDER}/<folder>.geojson per TopSky map folder`,
        "the includes and listed of the sector-file items a TopSky map names, in their datasets/<layer>.geojson",
    ];
}
//# sourceMappingURL=index.js.map