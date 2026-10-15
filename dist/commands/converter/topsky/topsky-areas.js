"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_PRE_ACTIVE_S = exports.AREAS_DATASET_FILE = void 0;
exports.areaUuid = areaUuid;
exports.parseAreas = parseAreas;
exports.buildAreasDataset = buildAreasDataset;
const topsky_active_1 = require("./topsky-active");
const topsky_show_when_1 = require("./topsky-show-when");
const layer_file_1 = require("../../../helper/layer-file");
const topsky_coords_1 = require("./topsky-coords");
const topsky_lexer_1 = require("./topsky-lexer");
const topsky_map_styles_1 = require("./topsky-map-styles");
const topsky_plugin_colours_1 = require("./topsky-plugin-colours");
const topsky_settings_1 = require("./topsky-settings");
exports.AREAS_DATASET_FILE = "areas.geojson";
const AREAS_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/areas.schema.json";
const INHIBIT_KEYWORDS = {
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
exports.DEFAULT_PRE_ACTIVE_S = 600;
const MAX_PRE_ACTIVE_S = 3600;
const CIRCLE_SPACING_DEGREES = 5;
const METRES_PER_NM = 1852;
// How an area is drawn while active and while pre-active, from its type: 1 to 5 an unfilled border,
// Active_Map_Type_N while active and Preactive_Map while pre-active, 1F to 5F the same borders over
// Active_RD_Infill_Map at 50%, T its category's CATEGORYDEF:Name:ActBorderStyle:ActFillColor:
// ActFillPattern:PreBorderStyle:PreFillColor:PreFillPattern. A colour of 0 is the guide's default:
// Active_Map for an unfilled active border, Active_RD_Map for a filled one, Preactive_Map for a
// pre-active one, Active_RD_Infill_Map for a fill.
// An AREA type nF fills at TopSky's old default percentage, 50: GDI+'s HatchStyle50Percent.
const DEFAULT_FILL_HATCH = 12;
// TopSky 2.6's defaults, Setup_COOPANS=0 then 1, from TopSky_Developer_Guide_Settings.xlsx.
const LABEL_DEFAULTS = {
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
function kindOf(line) {
    const type = (line.fields[1] ?? "").trim().toUpperCase();
    if (type === "M")
        return "mtcdInhibit";
    if (type === "S")
        return "stcaInhibit";
    if (type === "DD")
        return "clamRamInhibit";
    if (type === "T" || /^[1-5]F?$/.test(type))
        return "tsa";
    (0, topsky_lexer_1.warn)(line, `AREA type "${line.fields[1]}" is not one of T, 1 to 5, 1F to 5F, M, S or DD`);
    return null;
}
// A COORD line is either COORD:<lat>:<lon> or the sector file's REGIONS shape, one field holding
// "lat lon". Both appear in the wild, so both are read.
function coordOf(line) {
    if (line.fields.length >= 3)
        return (0, topsky_coords_1.coordinateFrom)(line, 1, 2, "vertex");
    const spaced = (0, topsky_coords_1.parseSpacedLatLon)(line.fields[1] ?? "");
    if (!spaced) {
        (0, topsky_lexer_1.warn)(line, `vertex "${line.fields[1] ?? ""}" is not a coordinate`);
        return null;
    }
    return spaced;
}
function bufferTriple(line) {
    const above = (0, topsky_lexer_1.numberField)(line, 1, "buffer above the separation level");
    const belowIfr = (0, topsky_lexer_1.numberField)(line, 2, "buffer below it for IFR");
    const belowVfr = (0, topsky_lexer_1.numberField)(line, 3, "buffer below it for VFR");
    if (above === undefined || belowIfr === undefined || belowVfr === undefined)
        return undefined;
    return [above, belowIfr, belowVfr];
}
function preActiveSeconds(line, at) {
    const seconds = (0, topsky_lexer_1.numberField)(line, at, "pre-active time");
    if (seconds === undefined)
        return undefined;
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_PRE_ACTIVE_S) {
        (0, topsky_lexer_1.warn)(line, `pre-active time ${seconds} is not whole seconds from 0 to ${MAX_PRE_ACTIVE_S}, so it is not used`);
        return undefined;
    }
    return seconds;
}
/** The map item an area is: its uuid is "area-" and the slug of its name, unique in the file. */
function areaUuid(name) {
    return `area-${(0, layer_file_1.layerSlug)(name)}`;
}
function area(block, zone, times, styling, result) {
    const kind = kindOf(block.header);
    if (!kind)
        return;
    const name = (block.header.fields[2] ?? "").trim();
    if (!name) {
        (0, topsky_lexer_1.warn)(block.header, "AREA has no name, so nothing could reference it");
        return;
    }
    const properties = { name, kind };
    const activation = [];
    const inhibits = [];
    const ring = [];
    let circleRing = null;
    let boundCircle = null;
    let lowerFt = DEFAULT_LOWER_FT;
    let upperFt = DEFAULT_UPPER_FT;
    let ownPreActiveS;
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
                const at = (0, topsky_coords_1.coordinateFrom)(line, 1, 2, "label position");
                const text = line.fields.slice(3).join(":").trim();
                if (at) {
                    const mercator = (0, topsky_coords_1.toMercator)(at);
                    if (mercator)
                        properties.label = { x: mercator[0], y: mercator[1], text };
                }
                break;
            }
            case "LIMITS": {
                const lower = (0, topsky_lexer_1.numberField)(line, 1, "lower limit");
                const upper = (0, topsky_lexer_1.numberField)(line, 2, "upper limit");
                if (lower !== undefined)
                    lowerFt = lower * HUNDREDS;
                if (upper !== undefined)
                    upperFt = upper * HUNDREDS;
                break;
            }
            case "ELEVATION": {
                const min = (0, topsky_lexer_1.numberField)(line, 1, "minimum ground elevation");
                const max = (0, topsky_lexer_1.numberField)(line, 2, "maximum ground elevation");
                if (min !== undefined)
                    properties.elevationMinFt = min * HUNDREDS;
                if (max !== undefined)
                    properties.elevationMaxFt = max * HUNDREDS;
                break;
            }
            case "BOUND": {
                // BOUND:C:<lat>:<lon>:<radiusNm>: the containment test the client runs, where the COORD
                // lines beside it only draw.
                if ((line.fields[1] ?? "").trim().toUpperCase() !== "C") {
                    (0, topsky_lexer_1.warn)(line, "only BOUND:C is defined");
                    break;
                }
                const centre = (0, topsky_coords_1.coordinateFrom)(line, 2, 3, "bound centre");
                const radiusNm = (0, topsky_lexer_1.numberField)(line, 4, "bound radius");
                if (centre && radiusNm !== undefined && radiusNm > 0) {
                    const mercator = (0, topsky_coords_1.toMercator)(centre);
                    if (mercator)
                        boundCircle = { x: mercator[0], y: mercator[1], radiusM: radiusNm * METRES_PER_NM };
                }
                break;
            }
            case "CIRCLE": {
                const centre = (0, topsky_coords_1.coordinateFrom)(line, 1, 2, "circle centre");
                const radiusNm = (0, topsky_lexer_1.numberField)(line, 3, "circle radius");
                const spacing = line.fields[4] ? Number(line.fields[4]) : CIRCLE_SPACING_DEGREES;
                if (!centre || radiusNm === undefined || radiusNm <= 0)
                    break;
                if (ring.length > 0) {
                    (0, topsky_lexer_1.warn)(line, "CIRCLE and COORD never appear on the same area; the COORD ring is dropped");
                    ring.length = 0;
                }
                circleRing = (0, topsky_coords_1.densifyCircle)(centre, radiusNm, Number.isFinite(spacing) ? spacing : CIRCLE_SPACING_DEGREES);
                const mercator = (0, topsky_coords_1.toMercator)(centre);
                if (mercator && !boundCircle) {
                    boundCircle = { x: mercator[0], y: mercator[1], radiusM: radiusNm * METRES_PER_NM };
                }
                result.counts.circles++;
                break;
            }
            case "COORD": {
                if (circleRing) {
                    (0, topsky_lexer_1.warn)(line, "COORD after a CIRCLE on the same area is dropped");
                    break;
                }
                const point = coordOf(line);
                if (point)
                    ring.push(point);
                break;
            }
            case "ACTIVE": {
                const rule = (0, topsky_active_1.parseActive)(line);
                if (rule)
                    activation.push(rule);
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
                (0, topsky_lexer_1.warn)(line, `unknown AREA property "${line.keyword}"`);
                break;
        }
    }
    const polygon = (0, topsky_coords_1.ringToPolygon)(circleRing ?? ring);
    if (!polygon) {
        (0, topsky_lexer_1.warn)(block.header, `area "${name}" has no usable geometry and is dropped`);
        return;
    }
    const folded = (0, topsky_active_1.foldSchedules)(activation, zone);
    result.counts.foldedSchedules += folded.folded;
    result.counts.partialSchedules += folded.partial;
    if (folded.partial > 0) {
        (0, topsky_lexer_1.warn)(block.header, `area "${name}" has ${folded.partial} schedule range(s) that do not match across the periods once converted to ${zone}, so they are kept as the UTC the file wrote and will need the yearly edit`);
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
    if (inhibits.length > 0)
        properties.inhibits = inhibits;
    if (boundCircle)
        properties.circle = boundCircle;
    properties.activation = folded.rules.map(activationEntry);
    if (folded.rules.some((rule) => rule.kind === "schedule"))
        result.counts.withSchedules++;
    if (folded.rules.some((rule) => rule.kind === "aup"))
        result.counts.withAup++;
    if (folded.rules.length === 0) {
        (0, topsky_lexer_1.warn)(block.header, `area "${name}" has no ACTIVE rule, so it is inactive until a controller activates it`);
    }
    for (const key of Object.keys(properties)) {
        if (properties[key] === undefined)
            delete properties[key];
    }
    result.features.push({ type: "Feature", geometry: polygon, properties });
    result.counts.areas++;
}
function looksOf(header, category, styling) {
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
    if (type !== "T")
        return { active: null, preActive: null };
    const definition = category !== undefined ? styling.categories[category] : undefined;
    if (!definition) {
        return {
            active: bordered(colourOf("Active_Map", header, styling)),
            preActive: bordered(colourOf("Preactive_Map", header, styling)),
        };
    }
    const activeFilled = definition.fields[4] !== undefined && (0, topsky_map_styles_1.parseFillPattern)(definition, 4) !== null;
    return {
        active: categoryLook(definition, 2, activeFilled ? "Active_RD_Map" : "Active_Map", styling),
        preActive: categoryLook(definition, 5, "Preactive_Map", styling),
    };
}
// A CATEGORYDEF state: its border style at field `at`, then its fill colour and fill pattern.
function categoryLook(definition, at, defaultBorder, styling) {
    const pattern = definition.fields[at + 2] === undefined ? null : (0, topsky_map_styles_1.parseFillPattern)(definition, at + 2);
    const [borderCode, widthText] = (definition.fields[at] ?? "0").trim().split("/");
    const border = colourOf(codedColour(borderCode, defaultBorder), definition, styling);
    const width = Number(widthText);
    const fill = pattern ? colourOf(codedColour(definition.fields[at + 1], "Active_RD_Infill_Map"), definition, styling) : null;
    return bordered(border, widthText !== undefined && width > 0 ? width : undefined, fill && pattern ? { color: fill, ...pattern } : undefined);
}
function bordered(border, width, fillStyle) {
    if (!border)
        return null;
    const look = { lineStyle: width === undefined ? { color: border } : { color: border, width } };
    if (fillStyle)
        look.fillStyle = fillStyle;
    return look;
}
// The settings' reduced label, as a category's CATEGORYDEF_LABEL:Name:LabelName:LabelMapText:
// LabelUserText:LabelLevels:LabelTimes:LabelNext overrides it.
function labelItemsOf(category, styling) {
    const override = category !== undefined ? styling.labels[category] : undefined;
    if (!override)
        return { ...styling.labelItems };
    const on = (index) => (override.fields[index] ?? "").trim() === "1";
    return {
        name: on(2),
        mapText: on(3),
        userText: on(4) ? Math.max(styling.labelItems.userText, 1) : 0,
        levels: on(5),
        times: on(6),
        next: on(7),
    };
}
function settingsLabelItems(settings) {
    const pair = (name) => {
        const raw = settings.areaDisplay[name] ?? LABEL_DEFAULTS[name][settings.coopans ? 1 : 0];
        const [first, second] = raw.split(",").map((part) => Number(part.trim()));
        return [Number.isFinite(first) ? first : 0, Number.isFinite(second) ? second : 0];
    };
    const shown = (name) => {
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
function displayOf(styling) {
    const settings = styling.settings.areaDisplay;
    const size = Number(settings.Areas_Label_FontSize);
    const display = {
        font: settings.Areas_Label_Font?.trim() || DEFAULT_LABEL_FONT,
        fontSize: Number.isFinite(size) && size >= 1 && size <= 99 ? size : DEFAULT_LABEL_FONT_SIZE,
        aupUserText: settings.Areas_AUP_UserText ?? DEFAULT_AUP_USER_TEXT,
    };
    const activeText = colourOf("Active_Text_Map", null, styling);
    const preActiveText = colourOf("Preactive_Text_Map", null, styling);
    if (activeText)
        display.activeText = activeText;
    if (preActiveText)
        display.preActiveText = preActiveText;
    return display;
}
// A CATEGORYDEF colour field: 0 the default named, 1 to 20 Active_Map_Type_N.
function codedColour(code, fallback) {
    const number = Number((code ?? "0").trim());
    return Number.isInteger(number) && number >= 1 && number <= 20 ? `Active_Map_Type_${number}` : fallback;
}
// A plugin colour from the settings files, else the plugin's own default.
function colourOf(name, line, styling) {
    const colour = styling.settings.colours[name] ?? (0, topsky_plugin_colours_1.pluginDefaultColour)(name, styling.settings.coopans);
    if (colour)
        return [...colour];
    if (line && !styling.warned.has(name)) {
        styling.warned.add(name);
        (0, topsky_lexer_1.warn)(line, `colour "${name}" is set by no settings file and has no plugin default, so its areas are drawn in no colour`);
    }
    return null;
}
/**
 * One rule as an activation entry: the condition it holds on, a schedule's own limits beside it,
 * and the AUP id whose notice period supplies the limits of an AUP rule.
 */
function activationEntry(rule) {
    const entry = { when: (0, topsky_show_when_1.conditionOfActivation)(rule) };
    if (rule.kind === "aup")
        entry.aup = rule.ref;
    if (rule.kind === "schedule") {
        if (rule.lowerFt !== undefined)
            entry.lowerFt = rule.lowerFt;
        if (rule.upperFt !== undefined)
            entry.upperFt = rule.upperFt;
        if (rule.userText !== undefined)
            entry.userText = rule.userText;
    }
    return entry;
}
function parseAreas(file, content, zone, preActiveSetting = exports.DEFAULT_PRE_ACTIVE_S, settings = (0, topsky_settings_1.emptySettings)()) {
    const styling = { categories: {}, labels: {}, labelItems: settingsLabelItems(settings), settings, warned: new Set() };
    const result = {
        features: [],
        counts: { areas: 0, circles: 0, withSchedules: 0, withAup: 0, foldedSchedules: 0, partialSchedules: 0 },
        display: displayOf(styling),
    };
    const lines = (0, topsky_lexer_1.lex)(file, content);
    const grouped = (0, topsky_lexer_1.blocks)(lines, ["AREA"]);
    const times = { byCategory: {}, setting: preActiveSetting };
    for (const line of grouped.preamble) {
        if (line.keyword === "CATEGORYDEF_TIMES") {
            const category = (line.fields[1] ?? "").trim();
            const seconds = preActiveSeconds(line, 2);
            if (category && seconds !== undefined)
                times.byCategory[category] = seconds;
            continue;
        }
        if (line.keyword === "CATEGORYDEF") {
            const category = (line.fields[1] ?? "").trim();
            if (category)
                styling.categories[category] = line;
            continue;
        }
        if (line.keyword === "CATEGORYDEF_LABEL") {
            const category = (line.fields[1] ?? "").trim();
            if (category)
                styling.labels[category] = line;
            continue;
        }
        (0, topsky_lexer_1.warn)(line, `line before the first AREA block is dropped ("${line.keyword}")`);
    }
    for (const block of grouped.blocks)
        area(block, zone, times, styling, result);
    suffixSharedUuids(result.features);
    return result;
}
// Two names with one slug would be one map item; the second keeps its own uuid with a suffix.
function suffixSharedUuids(features) {
    const seen = new Map();
    for (const feature of features) {
        const properties = feature.properties;
        const uuid = properties.uuid;
        const count = (seen.get(uuid) ?? 0) + 1;
        seen.set(uuid, count);
        if (count > 1)
            properties.uuid = `${uuid}-${count}`;
    }
}
/**
 * The areas as a map layer: an item per area, shown while it is active or pre-active, ahead of the
 * features as every layer header is. The header and file names are the dataset's own.
 */
function buildAreasDataset(result, file = "TopSkyAreas.txt") {
    return {
        $schema: AREAS_SCHEMA,
        name: "Segregated and restricted areas converted from TopSkyAreas.txt",
        origin: { kind: "topsky-areas", file },
        display: result.display,
        items: result.features.map((feature) => {
            const properties = feature.properties;
            const entry = (0, topsky_show_when_1.listEntry)(properties.name);
            return {
                uuid: properties.uuid,
                name: properties.name,
                showWhen: ["OR", [["has", "activeAreas", entry], ["has", "preActiveAreas", entry]]],
            };
        }),
        type: "FeatureCollection",
        features: result.features,
    };
}
//# sourceMappingURL=topsky-areas.js.map