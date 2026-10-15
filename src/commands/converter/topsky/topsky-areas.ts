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
  display: AreasDisplay;
}

export interface AreasDataset extends GeoJSON.FeatureCollection {
  $schema: string;
  name: string;
  origin: { kind: "topsky-areas"; file: string };
  display: AreasDisplay;
  items: AreaItem[];
}

// A map item per area: drawn while the area is active or pre-active.
export interface AreaItem {
  uuid: string;
  name: string;
  showWhen: unknown[];
}

// How an area is drawn while active and while pre-active, from its type: 1 to 5 an unfilled border,
// Active_Map_Type_N while active and Preactive_Map while pre-active, 1F to 5F the same borders over
// Active_RD_Infill_Map at 50%, T its category's CATEGORYDEF:Name:ActBorderStyle:ActFillColor:
// ActFillPattern:PreBorderStyle:PreFillColor:PreFillPattern. A colour of 0 is the guide's default:
// Active_Map for an unfilled active border, Active_RD_Map for a filled one, Preactive_Map for a
// pre-active one, Active_RD_Infill_Map for a fill.
// An AREA type nF fills at TopSky's old default percentage, 50: GDI+'s HatchStyle50Percent.
const DEFAULT_FILL_HATCH = 12;

interface AreaLook {
  lineStyle: { color: number[]; width?: number };
  fillStyle?: { color: number[]; opacity?: number; hatch?: number };
}

// What the reduced area label shows, TopSky's Areas_Label_* "enabled,reduced" pairs read as shown or
// not. userText is the style while shown (1 the data file's, 2 also a period's, 3 also a NOTAM id), else 0.
export interface AreaLabelItems {
  name: boolean;
  mapText: boolean;
  userText: number;
  levels: boolean;
  times: boolean;
  next: boolean;
}

// The labels' font and colours, and the user text an AUP period carries when the notice gives none.
export interface AreasDisplay {
  font: string;
  fontSize: number;
  activeText?: number[];
  preActiveText?: number[];
  aupUserText: string;
}

// TopSky 2.6's defaults, Setup_COOPANS=0 then 1, from TopSky_Developer_Guide_Settings.xlsx.
const LABEL_DEFAULTS: Record<string, [string, string]> = {
  Areas_Label_Name: ["1,0", "0,0"],
  Areas_Label_MapText: ["1,1", "1,0"],
  Areas_Label_UserText: ["0,0", "1,1"],
  Areas_Label_Levels: ["1,1", "1,1"],
  Areas_Label_Times: ["0,0", "1,0"],
  Areas_Label_NextPeriod: ["0,0", "1,1"],
};
const DEFAULT_LABEL_FONT = "EuroScope";
const DEFAULT_LABEL_FONT_SIZE = 10;
const DEFAULT_AUP_USER_TEXT = "AUP";

interface AreaStyling {
  categories: Record<string, TopSkyLine>;
  labels: Record<string, TopSkyLine>;
  labelItems: AreaLabelItems;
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
  const looks = looksOf(block.header, category, styling);
  properties.display = {
    ...(looks.active ? { active: looks.active } : {}),
    ...(looks.preActive ? { preActive: looks.preActive } : {}),
    label: labelItemsOf(category, styling),
  };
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

function looksOf(
  header: TopSkyLine,
  category: string | undefined,
  styling: AreaStyling
): { active: AreaLook | null; preActive: AreaLook | null } {
  const type = (header.fields[1] ?? "").trim().toUpperCase();
  const numbered = /^([1-5])(F?)$/.exec(type);
  if (numbered) {
    const fill = numbered[2] ? colourOf("Active_RD_Infill_Map", header, styling) : null;
    const fillStyle = fill ? { color: fill, hatch: DEFAULT_FILL_HATCH } : undefined;
    return {
      active: bordered(colourOf(`Active_Map_Type_${numbered[1]}`, header, styling), undefined, fillStyle),
      preActive: bordered(colourOf("Preactive_Map", header, styling), undefined, fillStyle),
    };
  }
  if (type !== "T") return { active: null, preActive: null };

  const definition = category !== undefined ? styling.categories[category] : undefined;
  if (!definition) {
    return {
      active: bordered(colourOf("Active_Map", header, styling)),
      preActive: bordered(colourOf("Preactive_Map", header, styling)),
    };
  }
  const activeFilled = definition.fields[4] !== undefined && parseFillPattern(definition, 4) !== null;
  return {
    active: categoryLook(definition, 2, activeFilled ? "Active_RD_Map" : "Active_Map", styling),
    preActive: categoryLook(definition, 5, "Preactive_Map", styling),
  };
}

// A CATEGORYDEF state: its border style at field `at`, then its fill colour and fill pattern.
function categoryLook(definition: TopSkyLine, at: number, defaultBorder: string, styling: AreaStyling): AreaLook | null {
  const pattern = definition.fields[at + 2] === undefined ? null : parseFillPattern(definition, at + 2);
  const [borderCode, widthText] = (definition.fields[at] ?? "0").trim().split("/");
  const border = colourOf(codedColour(borderCode, defaultBorder), definition, styling);
  const width = Number(widthText);
  const fill = pattern ? colourOf(codedColour(definition.fields[at + 1], "Active_RD_Infill_Map"), definition, styling) : null;
  return bordered(border, widthText !== undefined && width > 0 ? width : undefined, fill && pattern ? { color: fill, ...pattern } : undefined);
}

function bordered(border: number[] | null, width?: number, fillStyle?: AreaLook["fillStyle"]): AreaLook | null {
  if (!border) return null;
  const look: AreaLook = { lineStyle: width === undefined ? { color: border } : { color: border, width } };
  if (fillStyle) look.fillStyle = fillStyle;
  return look;
}

// The settings' reduced label, as a category's CATEGORYDEF_LABEL:Name:LabelName:LabelMapText:
// LabelUserText:LabelLevels:LabelTimes:LabelNext overrides it.
function labelItemsOf(category: string | undefined, styling: AreaStyling): AreaLabelItems {
  const override = category !== undefined ? styling.labels[category] : undefined;
  if (!override) return { ...styling.labelItems };
  const on = (index: number) => (override.fields[index] ?? "").trim() === "1";
  return {
    name: on(2),
    mapText: on(3),
    userText: on(4) ? Math.max(styling.labelItems.userText, 1) : 0,
    levels: on(5),
    times: on(6),
    next: on(7),
  };
}

function settingsLabelItems(settings: TopSkySettings): AreaLabelItems {
  const pair = (name: string): [number, number] => {
    const raw = settings.areaDisplay[name] ?? LABEL_DEFAULTS[name][settings.coopans ? 1 : 0];
    const [first, second] = raw.split(",").map((part) => Number(part.trim()));
    return [Number.isFinite(first) ? first : 0, Number.isFinite(second) ? second : 0];
  };
  const shown = (name: string) => {
    const [enabled, reduced] = pair(name);
    return enabled > 0 && reduced > 0;
  };
  const [style, reduced] = pair("Areas_Label_UserText");
  return {
    name: shown("Areas_Label_Name"),
    mapText: shown("Areas_Label_MapText"),
    userText: reduced > 0 ? style : 0,
    levels: shown("Areas_Label_Levels"),
    times: shown("Areas_Label_Times"),
    next: shown("Areas_Label_NextPeriod"),
  };
}

function displayOf(styling: AreaStyling): AreasDisplay {
  const settings = styling.settings.areaDisplay;
  const size = Number(settings.Areas_Label_FontSize);
  const display: AreasDisplay = {
    font: settings.Areas_Label_Font?.trim() || DEFAULT_LABEL_FONT,
    fontSize: Number.isFinite(size) && size >= 1 && size <= 99 ? size : DEFAULT_LABEL_FONT_SIZE,
    aupUserText: settings.Areas_AUP_UserText ?? DEFAULT_AUP_USER_TEXT,
  };
  const activeText = colourOf("Active_Text_Map", null, styling);
  const preActiveText = colourOf("Preactive_Text_Map", null, styling);
  if (activeText) display.activeText = activeText;
  if (preActiveText) display.preActiveText = preActiveText;
  return display;
}

// A CATEGORYDEF colour field: 0 the default named, 1 to 20 Active_Map_Type_N.
function codedColour(code: string | undefined, fallback: string): string {
  const number = Number((code ?? "0").trim());
  return Number.isInteger(number) && number >= 1 && number <= 20 ? `Active_Map_Type_${number}` : fallback;
}

// A plugin colour from the settings files, else the plugin's own default.
function colourOf(name: string, line: TopSkyLine | null, styling: AreaStyling): number[] | null {
  const colour = styling.settings.colours[name] ?? pluginDefaultColour(name, styling.settings.coopans);
  if (colour) return [...colour];
  if (line && !styling.warned.has(name)) {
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
  const styling: AreaStyling = { categories: {}, labels: {}, labelItems: settingsLabelItems(settings), settings, warned: new Set() };
  const result: AreasResult = {
    features: [],
    counts: { areas: 0, circles: 0, withSchedules: 0, withAup: 0, foldedSchedules: 0, partialSchedules: 0 },
    display: displayOf(styling),
  };

  const lines = lex(file, content);
  const grouped = blocks(lines, ["AREA"]);
  const times: PreActiveTimes = { byCategory: {}, setting: preActiveSetting };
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
    if (line.keyword === "CATEGORYDEF_LABEL") {
      const category = (line.fields[1] ?? "").trim();
      if (category) styling.labels[category] = line;
      continue;
    }
    warn(line, `line before the first AREA block is dropped ("${line.keyword}")`);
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
    display: result.display,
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
