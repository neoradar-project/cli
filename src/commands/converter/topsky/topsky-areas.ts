import { ActivationRule, foldSchedules, parseActive } from "./topsky-active";
import { conditionOfActivation, listEntry } from "./topsky-show-when";
import { layerSlug } from "../../../helper/layer-file";
import {
  coordinateFrom,
  densifyCircle,
  LatLon,
  parseSpacedLatLon,
  ringToPolygon,
  toMercator,
} from "./topsky-coords";
import { blocks, lex, numberField, TopSkyBlock, TopSkyLine, warn } from "./topsky-lexer";
import { parseFillPattern } from "./topsky-map-styles";
import { pluginDefaultColour } from "./topsky-plugin-colours";
import { emptySettings, TopSkySettings } from "./topsky-settings";

export const AREAS_DATASET_FILE = "areas.geojson";

const AREAS_SCHEMA =
  "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/areas.schema.json";

// The area's job. The digit on an AREA line is a border colour and F means filled, both display
// only, so every one of them is a TSA area the proximity nets probe.
export type AreaKind = "tsa" | "stcaInhibit" | "mtcdInhibit" | "clamRamInhibit";

// The nets an area switches off inside itself while it is active.
export type AreaInhibit = "msaw" | "aiw" | "apw" | "sap" | "clamRam";

const INHIBIT_KEYWORDS: Record<string, AreaInhibit> = {
  NOMSAW: "msaw",
  NOAIW: "aiw",
  NOAPW: "apw",
  NOSAP: "sap",
  NOCLAMRAM: "clamRam",
};

// LIMITS is in HUNDREDS of feet; absent means the whole column while the area is active.
const HUNDREDS = 100;
const DEFAULT_LOWER_FT = 0;
const DEFAULT_UPPER_FT = 999999;

// TopSky's Areas_PreActiveTime default, and the range TIMES and CATEGORYDEF_TIMES take.
export const DEFAULT_PRE_ACTIVE_S = 600;
const MAX_PRE_ACTIVE_S = 3600;

const CIRCLE_SPACING_DEGREES = 5;
const METRES_PER_NM = 1852;

export interface AreasResult {
  features: GeoJSON.Feature[];
  counts: {
    areas: number;
    circles: number;
    withSchedules: number;
    withAup: number;
    foldedSchedules: number;
    partialSchedules: number;
  };
}

export interface AreasDataset extends GeoJSON.FeatureCollection {
  $schema: string;
  name: string;
  origin: { kind: "topsky-areas"; file: string };
  items: AreaItem[];
}

// A map item per area: drawn while the area is active or pre-active.
export interface AreaItem {
  uuid: string;
  name: string;
  showWhen: unknown[];
}

// The look of an active area, from its type: 1 to 5 an unfilled border in Active_Map_Type_N, 1F to
// 5F the same border over a fill, T its category's CATEGORYDEF:Name:ActBorderStyle:ActFillColor:ActFillPattern.
// A colour of 0 is the guide's default: Active_Map for an unfilled border, Active_RD_Map for a
// filled one, Active_RD_Infill_Map at 50% for the fill.
const DEFAULT_FILL_OPACITY = 0.5;

interface AreaLook {
  lineStyle: { color: number[]; width?: number };
  fillStyle?: { color: number[]; opacity?: number; hatch?: number };
}

interface AreaStyling {
  categories: Record<string, TopSkyLine>;
  settings: TopSkySettings;
  warned: Set<string>;
}

// Where the pre-active time comes from, most specific first: the area's TIMES, its category's
// CATEGORYDEF_TIMES, then Areas_PreActiveTime.
interface PreActiveTimes {
  byCategory: Record<string, number>;
  setting: number;
}

function kindOf(line: TopSkyLine): AreaKind | null {
  const type = (line.fields[1] ?? "").trim().toUpperCase();
  if (type === "M") return "mtcdInhibit";
  if (type === "S") return "stcaInhibit";
  if (type === "DD") return "clamRamInhibit";
  if (type === "T" || /^[1-5]F?$/.test(type)) return "tsa";
  warn(line, `AREA type "${line.fields[1]}" is not one of T, 1 to 5, 1F to 5F, M, S or DD`);
  return null;
}

// A COORD line is either COORD:<lat>:<lon> or the sector file's REGIONS shape, one field holding
// "lat lon". Both appear in the wild, so both are read.
function coordOf(line: TopSkyLine): LatLon | null {
  if (line.fields.length >= 3) return coordinateFrom(line, 1, 2, "vertex");
  const spaced = parseSpacedLatLon(line.fields[1] ?? "");
  if (!spaced) {
    warn(line, `vertex "${line.fields[1] ?? ""}" is not a coordinate`);
    return null;
  }
  return spaced;
}

function bufferTriple(line: TopSkyLine): [number, number, number] | undefined {
  const above = numberField(line, 1, "buffer above the separation level");
  const belowIfr = numberField(line, 2, "buffer below it for IFR");
  const belowVfr = numberField(line, 3, "buffer below it for VFR");
  if (above === undefined || belowIfr === undefined || belowVfr === undefined) return undefined;
  return [above, belowIfr, belowVfr];
}

function preActiveSeconds(line: TopSkyLine, at: number): number | undefined {
  const seconds = numberField(line, at, "pre-active time");
  if (seconds === undefined) return undefined;
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_PRE_ACTIVE_S) {
    warn(line, `pre-active time ${seconds} is not whole seconds from 0 to ${MAX_PRE_ACTIVE_S}, so it is not used`);
    return undefined;
  }
  return seconds;
}

/** The map item an area is: its uuid is "area-" and the slug of its name, unique in the file. */
export function areaUuid(name: string): string {
  return `area-${layerSlug(name)}`;
}

function area(block: TopSkyBlock, zone: string, times: PreActiveTimes, styling: AreaStyling, result: AreasResult): void {
  const kind = kindOf(block.header);
  if (!kind) return;

  const name = (block.header.fields[2] ?? "").trim();
  if (!name) {
    warn(block.header, "AREA has no name, so nothing could reference it");
    return;
  }

  const properties: Record<string, unknown> = { name, kind };
  const activation: ActivationRule[] = [];
  const inhibits: AreaInhibit[] = [];
  const ring: LatLon[] = [];
  let circleRing: LatLon[] | null = null;
  let boundCircle: { x: number; y: number; radiusM: number } | null = null;
  let lowerFt = DEFAULT_LOWER_FT;
  let upperFt = DEFAULT_UPPER_FT;
  let ownPreActiveS: number | undefined;

  for (const line of block.lines) {
    if (INHIBIT_KEYWORDS[line.keyword]) {
      inhibits.push(INHIBIT_KEYWORDS[line.keyword]);
      continue;
    }

    switch (line.keyword) {
      case "CATEGORY":
        properties.category = (line.fields[1] ?? "").trim();
        break;
      case "GROUP":
        // Plugin type A only; nothing in a dataset reads it.
        break;
      case "TIMES":
        ownPreActiveS = preActiveSeconds(line, 1);
        break;
      case "USERTEXT":
        properties.userText = line.fields.slice(1).join(":").trim();
        break;
      case "LABEL": {
        const at = coordinateFrom(line, 1, 2, "label position");
        const text = line.fields.slice(3).join(":").trim();
        if (at) {
          const mercator = toMercator(at);
          if (mercator) properties.label = { x: mercator[0], y: mercator[1], text };
        }
        break;
      }
      case "LIMITS": {
        const lower = numberField(line, 1, "lower limit");
        const upper = numberField(line, 2, "upper limit");
        if (lower !== undefined) lowerFt = lower * HUNDREDS;
        if (upper !== undefined) upperFt = upper * HUNDREDS;
        break;
      }
      case "ELEVATION": {
        const min = numberField(line, 1, "minimum ground elevation");
        const max = numberField(line, 2, "maximum ground elevation");
        if (min !== undefined) properties.elevationMinFt = min * HUNDREDS;
        if (max !== undefined) properties.elevationMaxFt = max * HUNDREDS;
        break;
      }
      case "BOUND": {
        // BOUND:C:<lat>:<lon>:<radiusNm>: the containment test the client runs, where the COORD
        // lines beside it only draw.
        if ((line.fields[1] ?? "").trim().toUpperCase() !== "C") {
          warn(line, "only BOUND:C is defined");
          break;
        }
        const centre = coordinateFrom(line, 2, 3, "bound centre");
        const radiusNm = numberField(line, 4, "bound radius");
        if (centre && radiusNm !== undefined && radiusNm > 0) {
          const mercator = toMercator(centre);
          if (mercator) boundCircle = { x: mercator[0], y: mercator[1], radiusM: radiusNm * METRES_PER_NM };
        }
        break;
      }
      case "CIRCLE": {
        const centre = coordinateFrom(line, 1, 2, "circle centre");
        const radiusNm = numberField(line, 3, "circle radius");
        const spacing = line.fields[4] ? Number(line.fields[4]) : CIRCLE_SPACING_DEGREES;
        if (!centre || radiusNm === undefined || radiusNm <= 0) break;
        if (ring.length > 0) {
          warn(line, "CIRCLE and COORD never appear on the same area; the COORD ring is dropped");
          ring.length = 0;
        }
        circleRing = densifyCircle(centre, radiusNm, Number.isFinite(spacing) ? spacing : CIRCLE_SPACING_DEGREES);
        const mercator = toMercator(centre);
        if (mercator && !boundCircle) {
          boundCircle = { x: mercator[0], y: mercator[1], radiusM: radiusNm * METRES_PER_NM };
        }
        result.counts.circles++;
        break;
      }
      case "COORD": {
        if (circleRing) {
          warn(line, "COORD after a CIRCLE on the same area is dropped");
          break;
        }
        const point = coordOf(line);
        if (point) ring.push(point);
        break;
      }
      case "ACTIVE": {
        const rule = parseActive(line);
        if (rule) activation.push(rule);
        break;
      }
      case "APW_BUFFER_LAT":
        properties.apwBufferLatNm = bufferTriple(line);
        break;
      case "APW_BUFFER_VERT":
        properties.apwBufferVertFt = bufferTriple(line);
        break;
      case "SAP_BUFFER_LAT":
        properties.sapBufferLatNm = bufferTriple(line);
        break;
      case "SAP_BUFFER_VERT":
        properties.sapBufferVertFt = bufferTriple(line);
        break;
      default:
        warn(line, `unknown AREA property "${line.keyword}"`);
        break;
    }
  }

  const polygon = ringToPolygon(circleRing ?? ring);
  if (!polygon) {
    warn(block.header, `area "${name}" has no usable geometry and is dropped`);
    return;
  }

  const folded = foldSchedules(activation, zone);
  result.counts.foldedSchedules += folded.folded;
  result.counts.partialSchedules += folded.partial;
  if (folded.partial > 0) {
    warn(
      block.header,
      `area "${name}" has ${folded.partial} schedule range(s) that do not match across the periods once converted to ${zone}, so they are kept as the UTC the file wrote and will need the yearly edit`
    );
  }

  properties.uuid = areaUuid(name);
  properties.lowerFt = lowerFt;
  properties.upperFt = upperFt;
  const category = typeof properties.category === "string" ? properties.category : undefined;
  properties.preActiveS = ownPreActiveS ?? (category !== undefined ? times.byCategory[category] : undefined) ?? times.setting;
  const look = lookOf(block.header, category, styling);
  if (look) {
    properties.lineStyle = look.lineStyle;
    if (look.fillStyle) properties.fillStyle = look.fillStyle;
  }
  if (inhibits.length > 0) properties.inhibits = inhibits;
  if (boundCircle) properties.circle = boundCircle;
  properties.activation = folded.rules.map(activationEntry);

  if (folded.rules.some((rule) => rule.kind === "schedule")) result.counts.withSchedules++;
  if (folded.rules.some((rule) => rule.kind === "aup")) result.counts.withAup++;
  if (folded.rules.length === 0) {
    warn(block.header, `area "${name}" has no ACTIVE rule, so it is inactive until a controller activates it`);
  }

  for (const key of Object.keys(properties)) {
    if (properties[key] === undefined) delete properties[key];
  }

  result.features.push({ type: "Feature", geometry: polygon, properties });
  result.counts.areas++;
}

function lookOf(header: TopSkyLine, category: string | undefined, styling: AreaStyling): AreaLook | null {
  const type = (header.fields[1] ?? "").trim().toUpperCase();
  const numbered = /^([1-5])(F?)$/.exec(type);
  if (numbered) {
    const border = colourOf(`Active_Map_Type_${numbered[1]}`, header, styling);
    if (!border) return null;
    if (!numbered[2]) return { lineStyle: { color: border } };
    const fill = colourOf("Active_RD_Infill_Map", header, styling);
    return fill ? { lineStyle: { color: border }, fillStyle: { color: fill, opacity: DEFAULT_FILL_OPACITY } } : { lineStyle: { color: border } };
  }
  if (type !== "T") return null;

  const definition = category !== undefined ? styling.categories[category] : undefined;
  if (!definition) {
    const border = colourOf("Active_Map", header, styling);
    return border ? { lineStyle: { color: border } } : null;
  }

  const pattern = parseFillPattern(definition, 4);
  const [borderCode, widthText] = (definition.fields[2] ?? "0").trim().split("/");
  const border = colourOf(codedColour(borderCode, pattern ? "Active_RD_Map" : "Active_Map"), definition, styling);
  if (!border) return null;
  const lineStyle: AreaLook["lineStyle"] = { color: border };
  const width = Number(widthText);
  if (widthText !== undefined && width > 0) lineStyle.width = width;
  if (!pattern) return { lineStyle };

  const fill = colourOf(codedColour(definition.fields[3], "Active_RD_Infill_Map"), definition, styling);
  return fill ? { lineStyle, fillStyle: { color: fill, ...pattern } } : { lineStyle };
}

// A CATEGORYDEF colour field: 0 the default named, 1 to 20 Active_Map_Type_N.
function codedColour(code: string | undefined, fallback: string): string {
  const number = Number((code ?? "0").trim());
  return Number.isInteger(number) && number >= 1 && number <= 20 ? `Active_Map_Type_${number}` : fallback;
}

// A plugin colour from the settings files, else the plugin's own default.
function colourOf(name: string, line: TopSkyLine, styling: AreaStyling): number[] | null {
  const colour = styling.settings.colours[name] ?? pluginDefaultColour(name, styling.settings.coopans);
  if (colour) return [...colour];
  if (!styling.warned.has(name)) {
    styling.warned.add(name);
    warn(line, `colour "${name}" is set by no settings file and has no plugin default, so its areas are drawn in no colour`);
  }
  return null;
}

/**
 * One rule as an activation entry: the condition it holds on, a schedule's own limits beside it,
 * and the AUP id whose notice period supplies the limits of an AUP rule.
 */
function activationEntry(rule: ActivationRule): Record<string, unknown> {
  const entry: Record<string, unknown> = { when: conditionOfActivation(rule) };
  if (rule.kind === "aup") entry.aup = rule.ref;
  if (rule.kind === "schedule") {
    if (rule.lowerFt !== undefined) entry.lowerFt = rule.lowerFt;
    if (rule.upperFt !== undefined) entry.upperFt = rule.upperFt;
    if (rule.userText !== undefined) entry.userText = rule.userText;
  }
  return entry;
}

export function parseAreas(
  file: string,
  content: string,
  zone: string,
  preActiveSetting = DEFAULT_PRE_ACTIVE_S,
  settings: TopSkySettings = emptySettings()
): AreasResult {
  const result: AreasResult = {
    features: [],
    counts: { areas: 0, circles: 0, withSchedules: 0, withAup: 0, foldedSchedules: 0, partialSchedules: 0 },
  };

  const lines = lex(file, content);
  const grouped = blocks(lines, ["AREA"]);
  const times: PreActiveTimes = { byCategory: {}, setting: preActiveSetting };
  const styling: AreaStyling = { categories: {}, settings, warned: new Set() };
  for (const line of grouped.preamble) {
    if (line.keyword === "CATEGORYDEF_TIMES") {
      const category = (line.fields[1] ?? "").trim();
      const seconds = preActiveSeconds(line, 2);
      if (category && seconds !== undefined) times.byCategory[category] = seconds;
      continue;
    }
    if (line.keyword === "CATEGORYDEF") {
      const category = (line.fields[1] ?? "").trim();
      if (category) styling.categories[category] = line;
      continue;
    }
    // CATEGORYDEF_LABEL is the area label's switches, which nothing draws yet.
    if (line.keyword !== "CATEGORYDEF_LABEL") {
      warn(line, `line before the first AREA block is dropped ("${line.keyword}")`);
    }
  }
  for (const block of grouped.blocks) area(block, zone, times, styling, result);
  suffixSharedUuids(result.features);
  return result;
}

// Two names with one slug would be one map item; the second keeps its own uuid with a suffix.
function suffixSharedUuids(features: GeoJSON.Feature[]) {
  const seen = new Map<string, number>();
  for (const feature of features) {
    const properties = feature.properties as Record<string, unknown>;
    const uuid = properties.uuid as string;
    const count = (seen.get(uuid) ?? 0) + 1;
    seen.set(uuid, count);
    if (count > 1) properties.uuid = `${uuid}-${count}`;
  }
}

/**
 * The areas as a map layer: an item per area, shown while it is active or pre-active, ahead of the
 * features as every layer header is. The header and file names are the dataset's own.
 */
export function buildAreasDataset(result: AreasResult, file = "TopSkyAreas.txt"): AreasDataset {
  return {
    $schema: AREAS_SCHEMA,
    name: "Segregated and restricted areas converted from TopSkyAreas.txt",
    origin: { kind: "topsky-areas", file },
    items: result.features.map((feature) => {
      const properties = feature.properties as Record<string, unknown>;
      const entry = listEntry(properties.name as string);
      return {
        uuid: properties.uuid as string,
        name: properties.name as string,
        showWhen: ["OR", [["has", "activeAreas", entry], ["has", "preActiveAreas", entry]]],
      };
    }),
    type: "FeatureCollection",
    features: result.features,
  };
}
