import fs from "fs";
import path from "path";
import { Ora } from "ora";

import {
  buildRadarsDataset,
  RADARS_DATASET_FILE,
  RadarSection,
  RadarsDataset,
} from "../../../helper/radars";
import { logTopSkyParsingWarning, topSkyParsingErrorCount } from "../../../helper/logger";
import { AREAS_DATASET_FILE, buildAreasDataset, parseAreas } from "./topsky-areas";
import { buildMsawDataset, MSAW_DATASET_FILE, parseMsaw } from "./topsky-msaw";
import { buildMapLayers, MapsFile, MapsParse, parseMaps, versionOf } from "./topsky-maps";
import { positionNamesFrom } from "./topsky-names";
import { sectorItemsFrom } from "./topsky-includes";
import { judgedOrder, linkMapItems } from "./topsky-map-links";
import { SectorLayers } from "./topsky-sector-layers";
import { MAPS_FOLDER, writeLayerFile } from "../../../helper/layer-file";
import { mergeRawVideo, parseTopSkyRadars } from "./topsky-radars";
import { emptySettings, parseSettings, TopSkySettings } from "./topsky-settings";
import { MapSymbol, parseTopSkySymbols } from "./topsky-symbols";
import { AreaActivationSources } from "../../../helper/server-dataset";

export const TOPSKY_FOLDER = "topsky";

// The pipeline stages, which are also the values --only takes.
export const TOPSKY_STAGES = ["maps", "msaw", "areas", "radars"] as const;
export type TopSkyStage = (typeof TOPSKY_STAGES)[number];

// A manual activation override file makes the plugin warn its user of a non-standard setup, so a
// package build that merged one silently would ship a picture no other controller sees. The same
// refusal posture assertNoLicensedArtifacts takes.
const REFUSED_FILE = "topskyareasmanualact.txt";

// The settings files, in the order the plugin loads them. The maps stage reads its colours from
// them and the areas stage its AUP URL; they are no stage of their own.
const SETTINGS_FILES = ["topskysettings.txt", "topskysettingslocal.txt"];

// Files the pipeline knows. Anything else in the folder is warned about once and left alone; the
// ones mapped to null write no dataset of their own.
const KNOWN_FILES: Record<string, TopSkyStage | null> = {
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
const NOT_CONVERTED_FILES: Record<string, string> = {
  "topskystca.txt":
    "NeoRadar does not read it. The client generates the STCA approach regions from the runway ends policy.json runwayMonitoring resolves: safetyNets.stca.finalApproach turns on a corridor behind every monitored landing end with system-wide values, .parallel names the runway pairs worked at the same time, and a no transgression zone is a zones.geojson zone carrying the tag its pair's ntzZoneTag names",
};

export interface TopSkyFileCount {
  file: string;
  stage: TopSkyStage | "skipped";
  parsed: number;
  written: number;
}

export interface TopSkyPipelineResult {
  ran: boolean;
  refused: boolean;
  files: TopSkyFileCount[];
  written: string[];
  warnings: number;
  // Set when the maps stage ran over at least one maps file.
  maps?: TopSkyMapsSummary;
  // Set when the areas stage ran: where the vAcc's AUP notice is published, for the server.
  areaSources?: AreaActivationSources;
}

export interface TopSkyMapsSummary {
  parsed: number;
  folders: number;
  // Maps with neither a FOLDER nor an ACTIVE line.
  refused: number;
  // Folders not written because another slugs to the same file name.
  refusedFolders: number;
  // Maps not written because another slugs to the same uuid.
  refusedMaps: number;
  // Every line by its keyword.
  lines: Record<string, number>;
  colours: MapsParse["colours"];
}

export interface TopSkyPipelineOptions {
  // The IANA zone the schedules fold into. The fold is self-checking, so a wrong zone folds
  // nothing and warns rather than moving an activation by an hour.
  timezone: string;
  // The sector file's [POSITIONS] ids, against which a map's ACTIVE:ID names are checked.
  positions?: ReadonlySet<string>;
  only?: TopSkyStage[];
  spinner?: Ora;
}

export function defaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function wants(options: TopSkyPipelineOptions, stage: TopSkyStage): boolean {
  return !options.only || options.only.includes(stage);
}

function addCounts(into: Record<string, number>, from: Record<string, number>) {
  for (const [key, count] of Object.entries(from)) into[key] = (into[key] ?? 0) + count;
}

// "LINE 3523, ACTIVE 1647, ...", the most used first.
function countList(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
    .map(([key, count]) => `${key} ${count}`)
    .join(", ");
}

function write(filePath: string, body: unknown): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(body, null, 2) + "\n", "utf8");
  return filePath;
}

function readRadars(datasetsPath: string): RadarsDataset | null {
  const filePath = path.join(datasetsPath, RADARS_DATASET_FILE);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as RadarsDataset;
  } catch (error) {
    logTopSkyParsingWarning(
      RADARS_DATASET_FILE,
      0,
      "",
      `existing radars.json cannot be read (${error instanceof Error ? error.message : "unknown error"}), so no raw video was merged`
    );
    return null;
  }
}

function areaSourcesOf(settings: TopSkySettings): AreaActivationSources {
  return settings.aupUrl ? { aupUrl: settings.aupUrl } : {};
}

// The vAcc's drawings of TopSky's own symbol types, which a map's SYMBOL line may name.
const SYMBOLS_FILE = "topskysymbols.txt";

function readTopSkySymbols(folder: string, entries: string[]): Record<string, MapSymbol> {
  const entry = entries.find((candidate) => candidate.toLowerCase() === SYMBOLS_FILE);
  return entry ? parseTopSkySymbols(entry, fs.readFileSync(path.join(folder, entry), "utf8")) : {};
}

// Both settings files when present, the local one last so it overrides.
function readSettings(folder: string, entries: string[]): TopSkySettings {
  const settings = emptySettings();
  for (const name of SETTINGS_FILES) {
    const entry = entries.find((candidate) => candidate.toLowerCase() === name);
    if (entry) parseSettings(entry, fs.readFileSync(path.join(folder, entry), "utf8"), settings);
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
export async function runTopSkyPipeline(
  packageEnvironmentPath: string,
  options: TopSkyPipelineOptions
): Promise<TopSkyPipelineResult> {
  const spinner = options.spinner;
  const folder = path.join(packageEnvironmentPath, TOPSKY_FOLDER);
  const datasetsPath = path.join(packageEnvironmentPath, "package", "datasets");
  const result: TopSkyPipelineResult = { ran: false, refused: false, files: [], written: [], warnings: 0 };

  if (!fs.existsSync(folder)) {
    spinner?.info(`No ${TOPSKY_FOLDER}/ folder, skipping the TopSky data pipeline.`);
    return result;
  }

  const before = topSkyParsingErrorCount;
  const entries = fs
    .readdirSync(folder)
    .filter((entry) => fs.statSync(path.join(folder, entry)).isFile());

  const refused = entries.find((entry) => entry.toLowerCase() === REFUSED_FILE);
  if (refused) {
    spinner?.fail(
      `${TOPSKY_FOLDER}/${refused} is a manual activation override; the package build does not merge one. Remove it and fold the change into TopSkyAreas.txt.`
    );
    result.refused = true;
    return result;
  }

  result.ran = true;
  const mapsFiles: MapsFile[] = [];
  const mapsSummary: TopSkyMapsSummary = {
    parsed: 0,
    folders: 0,
    refused: 0,
    refusedFolders: 0,
    refusedMaps: 0,
    lines: {},
    colours: { colordef: 0, settings: 0, pluginDefault: 0, unknown: 0 },
  };
  const settings = wants(options, "maps") || wants(options, "areas") ? readSettings(folder, entries) : emptySettings();
  let radarSection: RadarSection | null = null;
  const radarsDataset = readRadars(datasetsPath);
  // A map position written as a name is looked up in the sector-file datasets already written.
  const names = positionNamesFrom(datasetsPath);
  const sectorItems = sectorItemsFrom(datasetsPath);
  const topSkySymbols = wants(options, "maps") ? readTopSkySymbols(folder, entries) : {};

  for (const entry of entries) {
    const lower = entry.toLowerCase();
    if (lower in NOT_CONVERTED_FILES) {
      // A file-level finding has no line, so it logs line 0 as readRadars does.
      logTopSkyParsingWarning(entry, 0, "", `skipped: ${NOT_CONVERTED_FILES[lower]}`);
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

    const content = fs.readFileSync(path.join(folder, entry), "utf8");
    switch (stage) {
      case "maps": {
        const parsed = parseMaps(entry, content, settings, names, { timezone: options.timezone, positions: options.positions }, sectorItems, topSkySymbols);
        mapsFiles.push({ file: entry, version: versionOf(content), maps: parsed.maps, symbols: parsed.symbols, overrides: parsed.overrides });
        mapsSummary.parsed += parsed.maps.length;
        mapsSummary.refused += parsed.refused;
        addCounts(mapsSummary.lines, parsed.lines);
        for (const source of Object.keys(parsed.colours) as (keyof MapsParse["colours"])[]) {
          mapsSummary.colours[source] += parsed.colours[source];
        }
        result.maps = mapsSummary;
        result.files.push({ file: entry, stage, parsed: parsed.maps.length, written: 0 });
        break;
      }
      case "msaw": {
        const parsed = parseMsaw(entry, content);
        const filePath = write(path.join(datasetsPath, MSAW_DATASET_FILE), buildMsawDataset(parsed));
        result.written.push(filePath);
        result.files.push({ file: entry, stage, parsed: parsed.features.length, written: parsed.features.length });
        spinner?.info(
          `MSAW: ${parsed.counts.polygons} polygons, ${parsed.counts.circles} circles, ${parsed.counts.wedges} sectors, ${parsed.counts.boxes} boxes, ${parsed.counts.gridCells} grid cells.`
        );
        break;
      }
      case "areas": {
        const parsed = parseAreas(entry, content, options.timezone, settings.areasPreActiveS, settings);
        const filePath = write(path.join(datasetsPath, AREAS_DATASET_FILE), buildAreasDataset(parsed, entry));
        result.written.push(filePath);
        result.files.push({ file: entry, stage, parsed: parsed.counts.areas, written: parsed.counts.areas });
        result.areaSources = areaSourcesOf(settings);
        spinner?.info(
          `Areas: ${parsed.counts.areas} areas, ${parsed.counts.circles} circles, ${parsed.counts.withAup} on the AUP feed, ${parsed.counts.withSchedules} scheduled, ${parsed.counts.foldedSchedules} schedules folded into ${options.timezone}, ${parsed.counts.partialSchedules} left as UTC.`
        );
        break;
      }
      case "radars": {
        const parsed = parseTopSkyRadars(entry, content);
        if (!radarsDataset) {
          spinner?.warn(
            `${entry} carries ${parsed.parsed.length} stations but there is no datasets/radars.json to merge them onto; run the ESE conversion first.`
          );
          result.files.push({ file: entry, stage, parsed: parsed.parsed.length, written: 0 });
          break;
        }
        radarSection = radarsDataset;
        const merged = mergeRawVideo(radarSection, parsed);
        spinner?.info(
          `Radars: ${merged.matchedByName} matched by name, ${merged.matchedByLocation} by location, ${merged.added} added, ${merged.terrainLinesDropped} terrain lines dropped (the ESE HOLE polygons already mask coverage).`
        );
        result.files.push({ file: entry, stage, parsed: parsed.parsed.length, written: merged.matchedByName + merged.matchedByLocation + merged.added });
        break;
      }
    }
  }

  if (radarSection) {
    const filePath = write(
      path.join(datasetsPath, RADARS_DATASET_FILE),
      buildRadarsDataset(radarSection)
    );
    result.written.push(filePath);
  }

  if (mapsFiles.some((file) => file.maps.length > 0 || (file.overrides?.length ?? 0) > 0)) {
    const built = buildMapLayers(mapsFiles);
    const sectorLayers = new SectorLayers(datasetsPath);
    linkMapItems(built, sectorLayers, mapsFiles.flatMap((file) => file.overrides ?? []), judgedOrder(datasetsPath, built.layers));
    for (const layer of built.layers) {
      const filePath = path.join(datasetsPath, MAPS_FOLDER, `${layer.slug}.geojson`);
      writeLayerFile(filePath, {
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
    spinner?.info(
      `Maps: ${mapsSummary.parsed} maps merged into ${mapsSummary.folders} layers under ${MAPS_FOLDER}/; ${mapsSummary.refusedFolders} folders refused for sharing a file name, ${mapsSummary.refusedMaps} maps for sharing a uuid.`
    );
  }
  if (result.maps) {
    const colours = mapsSummary.colours;
    spinner?.info(
      `Map colours: ${colours.colordef} by COLORDEF, ${colours.settings} from the settings files, ${colours.pluginDefault} plugin defaults, ${colours.unknown} unknown. Maps refused for having no FOLDER and no ACTIVE line: ${mapsSummary.refused}.`
    );
    spinner?.info(`Map lines read: ${countList(mapsSummary.lines)}.`);
  }

  result.warnings = topSkyParsingErrorCount - before;
  return result;
}

// The dataset files a run may overwrite, named in convert's confirmation text so the contract for
// what it touches stays complete.
export function topSkyOutputNames(): string[] {
  return [
    `datasets/${MSAW_DATASET_FILE}`,
    `datasets/${AREAS_DATASET_FILE}`,
    `the rawVideo blocks in datasets/${RADARS_DATASET_FILE}`,
    `one datasets/${MAPS_FOLDER}/<folder>.geojson per TopSky map folder`,
    "the includes and listed of the sector-file items a TopSky map names, in their datasets/<layer>.geojson",
  ];
}
