"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LOCAL_LAYER_SLUG = exports.LOCAL_LAYER_NAME = exports.LOCAL_MAPS_FILE = exports.AUTO_FOLDER = void 0;
exports.parseMaps = parseMaps;
exports.asrTagsOf = asrTagsOf;
exports.buildMapLayers = buildMapLayers;
exports.versionOf = versionOf;
const topsky_coords_1 = require("./topsky-coords");
const topsky_map_coords_1 = require("./topsky-map-coords");
const topsky_position_1 = require("./topsky-position");
const topsky_map_styles_1 = require("./topsky-map-styles");
const topsky_map_text_1 = require("./topsky-map-text");
const topsky_symbols_1 = require("./topsky-symbols");
const topsky_sector_layers_1 = require("./topsky-sector-layers");
const topsky_show_when_1 = require("./topsky-show-when");
const topsky_helper_1 = require("../topsky-helper");
const topsky_lexer_1 = require("./topsky-lexer");
const layer_file_1 = require("../../../helper/layer-file");
const logger_1 = require("../../../helper/logger");
const topsky_plugin_colours_1 = require("./topsky-plugin-colours");
const topsky_settings_1 = require("./topsky-settings");
// The folder TopSky itself gives an automatically activating map that names none.
exports.AUTO_FOLDER = "AUTO";
// A map's visibility scope across radar screens. Every NeoRadar item is shown per view, so these write nothing.
const SCOPE_KEYWORDS = new Set(["GLOBAL", "SCREEN-SPECIFIC", "DEFAULT_GLOBAL", "DEFAULT_SCREEN-SPECIFIC"]);
/**
 * The map conversion: every drawing a map makes (LINE, COORD and the COORD_* lines, COORDLINE,
 * COORDPOLY, TEXT, SYMBOL) with the state it is drawn in (COLOR, STYLE, ZOOM, FONTSIZE, FONTSTYLE,
 * TEXTALIGN), the definitions it names (COLORDEF, LINESTYLEDEF, SYMBOLDEF) and each map's MAP,
 * FOLDER, LAYER and HIDDEN. ACTIVE and AND_ACTIVE are the item's showWhen, FILTER_ASR (ASRDATA) the
 * tags of what follows, FILTER_ID and FILTER_CALLSIGN its showWhen, and SCTFILEDATA the sector-file
 * items it includes. OTHER_MAP_ACT and OVERRIDE_SCT_MAP are kept for linkMapItems.
 */
function parseMaps(file, content, settings = (0, topsky_settings_1.emptySettings)(), names = () => null, activation = { timezone: "UTC" }, sectorItems = () => null, 
// TopSkySymbols.txt's drawings of the plugin's own symbol types, by the type in capitals.
topSkySymbols = {}) {
    const result = {
        maps: [],
        refused: 0,
        colours: { colordef: 0, settings: 0, pluginDefault: 0, unknown: 0 },
        symbols: {},
        lines: {},
        overrides: [],
    };
    const local = file.toLowerCase() === exports.LOCAL_MAPS_FILE;
    const colourDefs = new Map();
    // TopSky's own version string, which a label's <VersionString> is replaced by.
    const version = versionOf(content);
    // A TEXTALIGN before the first map is the file's default; one inside a map lasts to its end.
    let fileAlign = {};
    let textAlign = {};
    let fontSize = null;
    let fontStyle = null;
    // A SYMBOLDEF's element lines follow it up to the next line of any other kind.
    let symbol = null;
    // Each SYMBOLDEF by its name lowercased, as a SYMBOL line may spell it either way.
    const symbolNames = new Map();
    const lineStyleDefs = new Map();
    const warnedUnreadable = new Set();
    let currentMap = (0, topsky_helper_1.createEmptyMap)();
    let currentHeader = null;
    let currentAutomatic = false;
    // The map's HIDDEN line, which TopSky allows only on a map with an ACTIVE line.
    let hiddenLine = null;
    // The map's ACTIVE lines, each with the AND_ACTIVE lines under it.
    let arms = [];
    // null draws with no colour of its own: none named yet in this map, or a name nothing defines.
    let lineColour = null;
    let fillColour = null;
    // COLOR's third name: the background of a hatched COORDPOLY fill.
    let fillBackground = null;
    let lineColourNamed = false;
    // Set by a STYLE line; until one, a line is TopSky's solid 1-pixel default and writes neither.
    let lineWidth = null;
    let lineDash = topsky_map_styles_1.SOLID;
    // Set by ZOOM lines: what is drawn after one is not drawn below the first or above the second.
    let minPixelsPerNm = null;
    let maxPixelsPerNm = null;
    // Set by a FILTER_ASR line: the tags every drawing after it carries, until one clears them.
    let asrTags = null;
    // Set by FILTER_ID and FILTER_CALLSIGN lines: the conditions every drawing after one is drawn under.
    let idFilter = null;
    let callsignFilter = null;
    // The sector-file items SCTFILEDATA lines name, drawn whenever this map is.
    let includes = [];
    let fillColourNamed = false;
    let warnedNoColour = false;
    let currentLineString = null;
    const scopeLines = [];
    // The COORD that opened the pending run, for a warning when the run ends without a COORDLINE.
    let currentLineStringStart = null;
    let currentMultiLineString = null;
    // A COLORDEF, then the settings files, then the plugin's own default.
    const resolveColour = (line, name) => {
        const defined = colourDefs.get(name);
        if (defined) {
            result.colours.colordef++;
            return defined;
        }
        if ((0, topsky_plugin_colours_1.isPluginMapColour)(name)) {
            const unreadable = settings.unreadableColours[name];
            if (unreadable && !warnedUnreadable.has(name)) {
                warnedUnreadable.add(name);
                (0, topsky_lexer_1.warn)(line, `colour "${name}" is set at ${unreadable.file}:${unreadable.lineNumber} but not as r,g,b, so that setting is not used`);
            }
            if (settings.colours[name]) {
                result.colours.settings++;
                return settings.colours[name];
            }
            const pluginDefault = (0, topsky_plugin_colours_1.pluginDefaultColour)(name, settings.coopans);
            if (pluginDefault) {
                result.colours.pluginDefault++;
                return pluginDefault;
            }
        }
        result.colours.unknown++;
        (0, topsky_lexer_1.warn)(line, `colour "${name}" is defined by no COLORDEF, settings file or plugin default, so what it draws carries no colour`);
        return null;
    };
    // The point a line names from field `index`: a latitude and a longitude field, else one
    // <position> field holding coordinates or a name. Null when it is neither.
    const pointAt = (line, index) => {
        const pair = (0, topsky_position_1.readLatLon)(line.fields[index], line.fields[index + 1]);
        if (pair) {
            const at = (0, topsky_coords_1.toMercator)(pair);
            return at ? { at, fields: 2 } : null;
        }
        const token = line.fields[index] ?? "";
        const coordinates = (0, topsky_position_1.readPositionToken)(token);
        if (coordinates) {
            const at = (0, topsky_coords_1.toMercator)(coordinates);
            return at ? { at, fields: 1 } : null;
        }
        const named = names(token);
        if (!named)
            return null;
        if (named.places > 1)
            (0, topsky_lexer_1.warn)(line, `"${token}" is at ${named.places} places in the sector file; the first is used`);
        return { at: named.at, fields: 1 };
    };
    // A point for a COORD_* line: a latitude and a longitude field, or one <position> field.
    const positionAt = (line, index, fields) => {
        if (fields === 2)
            return (0, topsky_position_1.readLatLon)(line.fields[index], line.fields[index + 1]);
        const token = (line.fields[index] ?? "").trim();
        const coordinates = (0, topsky_position_1.readPositionToken)(token);
        if (coordinates)
            return coordinates;
        const named = names(token);
        if (!named)
            return null;
        if (named.places > 1)
            (0, topsky_lexer_1.warn)(line, `"${token}" is at ${named.places} places in the sector file; the first is used`);
        return (0, topsky_coords_1.fromMercator)(named.at);
    };
    // What a line drawn now carries: the colour once one is named, the width and dashes once a STYLE
    // line set them. Null when there is nothing to write.
    const lineStyleNow = () => {
        const style = {};
        if (lineColour)
            style.color = lineColour;
        if (lineWidth !== null)
            style.width = lineWidth;
        if (lineDash.dashArray)
            style.dashArray = lineDash.dashArray;
        if (lineDash.hidden)
            style.opacity = 0;
        return Object.keys(style).length > 0 ? style : null;
    };
    // The zoom limits, tags and showWhen every drawing after ZOOM and FILTER_* lines carries.
    const filterNow = () => {
        const showWhen = (0, topsky_show_when_1.filtersShowWhen)(idFilter, callsignFilter);
        return {
            ...(minPixelsPerNm !== null ? { minPixelsPerNm } : {}),
            ...(maxPixelsPerNm !== null ? { maxPixelsPerNm } : {}),
            ...(asrTags ? { tags: asrTags } : {}),
            ...(showWhen !== null ? { showWhen } : {}),
        };
    };
    // A line drawn now: its lineStyle when there is one to write, and its zoom limits.
    const lineDrawnNow = () => {
        const lineStyle = lineStyleNow();
        return { ...(lineStyle ? { lineStyle } : {}), ...filterNow() };
    };
    // What a label drawn now carries as its textStyle, omitted when it has nothing to say.
    const textStyleNow = (align, offset) => {
        const style = {
            ...(lineColour ? { color: lineColour } : {}),
            ...(fontSize ?? {}),
            ...(fontStyle ?? {}),
            ...align,
            ...(offset ? { offset } : {}),
        };
        return Object.keys(style).length > 0 ? { textStyle: style } : {};
    };
    // The alignment of one TEXT or SYMBOL line: its own flags after a slash, else the map's.
    const alignOf = (line) => {
        const slash = line.fields[0].indexOf("/");
        return slash < 0 ? textAlign : (0, topsky_map_text_1.parseTextAlign)(line, line.fields[0].slice(slash + 1));
    };
    const pushPoint = (at, drawn) => {
        currentMap.featureCollection.features.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: at },
            properties: { type: currentMap.folder, uuid: (0, topsky_helper_1.getUUID)(currentMap), ...drawn, ...filterNow() },
        });
    };
    const label = (text) => (version ? text.split("<VersionString>").join(version) : text);
    const warnNoColourOnce = (line) => {
        if (warnedNoColour)
            return;
        warnedNoColour = true;
        (0, topsky_lexer_1.warn)(line, "drawn with no colour, because no COLOR line before it in this map names one");
    };
    const flushLines = () => {
        if (currentLineString && currentLineString.coordinates.length > 0 && !lineColourNamed) {
            if (currentLineStringStart)
                warnNoColourOnce(currentLineStringStart);
        }
        const reset = (0, topsky_helper_1.pushFeatureIfValid)(currentLineString, currentMultiLineString, lineDrawnNow(), currentMap);
        currentLineString = reset.lineString;
        currentMultiLineString = reset.multiLineString;
    };
    const closeMap = () => {
        flushLines();
        if (!currentMap.folder) {
            if (currentAutomatic) {
                currentMap.folder = exports.AUTO_FOLDER;
                for (const feature of currentMap.featureCollection.features) {
                    feature.properties = {
                        ...feature.properties,
                        type: currentMap.folder,
                        uuid: (0, topsky_helper_1.getUUID)(currentMap),
                    };
                }
            }
            else {
                if (currentHeader) {
                    result.refused++;
                    (0, topsky_lexer_1.warn)(currentHeader, `map "${currentMap.name}" has no FOLDER and no ACTIVE line, which TopSky does not load, so it is not written`);
                }
                currentMap = (0, topsky_helper_1.createEmptyMap)();
            }
        }
        if (currentAutomatic)
            currentMap.showWhen = (0, topsky_show_when_1.showWhenOf)(arms, activation);
        // TopSkyMapsLocal.txt's folders are disregarded, so none of its maps is in a sector-file folder.
        const folder = local ? "" : (0, topsky_sector_layers_1.folderKey)(currentMap.folder);
        if (currentHeader && currentAutomatic && topsky_sector_layers_1.SECTOR_FOLDERS[folder]) {
            (0, topsky_lexer_1.warn)(currentHeader, `map "${currentMap.name}" has an ACTIVE line in folder "${currentMap.folder}", where TopSky does not allow an automatic map; it is written as read`);
        }
        // TopSky lists no map of a special folder: it is drawn with the sector-file item of its name.
        if (topsky_sector_layers_1.SPECIAL_FOLDERS.has(folder))
            currentMap.listed = false;
        if (includes.length > 0)
            currentMap.includes = includes;
        if (hiddenLine && currentMap.name) {
            currentMap.listed = false;
            if (!currentAutomatic) {
                (0, topsky_lexer_1.warn)(hiddenLine, `map "${currentMap.name}" is HIDDEN with no ACTIVE line, which TopSky requires, so it is written unlisted and only a profile row or an item including it shows it`);
            }
        }
        // A map that drew nothing is not written; SYMBOL and TEXT are not read yet.
        (0, topsky_helper_1.pushMapIfValid)(currentMap, result.maps);
        currentMap = (0, topsky_helper_1.createEmptyMap)();
        currentHeader = null;
        currentAutomatic = false;
        hiddenLine = null;
        arms = [];
        lineColour = null;
        fillColour = null;
        fillBackground = null;
        lineColourNamed = false;
        lineWidth = null;
        lineDash = topsky_map_styles_1.SOLID;
        textAlign = fileAlign;
        fontSize = null;
        fontStyle = null;
        minPixelsPerNm = null;
        maxPixelsPerNm = null;
        asrTags = null;
        idFilter = null;
        callsignFilter = null;
        includes = [];
        fillColourNamed = false;
        warnedNoColour = false;
    };
    // A TopSky symbol type the package's TopSkySymbols.txt draws, written into the file's symbols; else undefined after a warning.
    const topSkySymbolOf = (line, written) => {
        const type = written.toUpperCase();
        if (!topsky_symbols_1.TOPSKY_SYMBOL_TYPES.has(type)) {
            (0, topsky_lexer_1.warn)(line, `symbol "${written}" is no SYMBOLDEF in this file, so it draws only if the package's shapes.json defines it`);
            return undefined;
        }
        if (!topSkySymbols[type]) {
            (0, topsky_lexer_1.warn)(line, `symbol "${written}" is a TopSky symbol type, which the package's TopSkySymbols.txt does not draw and whose default drawing the guide does not give, so it draws only if the package's shapes.json defines it`);
            return undefined;
        }
        result.symbols[type] = topSkySymbols[type];
        return type;
    };
    const finishSymbol = () => {
        if (!symbol)
            return;
        if (symbol.name) {
            result.symbols[symbol.name] = symbol.finish();
            symbolNames.set(symbol.name.toLowerCase(), symbol.name);
        }
        symbol = null;
    };
    for (const line of (0, topsky_lexer_1.lex)(file, content)) {
        const raw = line.raw;
        const keyword = line.keyword.split("/")[0];
        result.lines[keyword] = (result.lines[keyword] ?? 0) + 1;
        if (topsky_symbols_1.SYMBOL_ELEMENT_KEYWORDS.includes(line.keyword)) {
            if (symbol)
                symbol.add(line);
            else
                (0, topsky_lexer_1.warn)(line, `${line.keyword} is outside a SYMBOLDEF, so it draws nothing`);
            continue;
        }
        finishSymbol();
        if (line.keyword === "SYMBOLDEF") {
            symbol = new topsky_symbols_1.SymbolBuilder(line);
            if (!symbol.name)
                (0, topsky_lexer_1.warn)(line, "SYMBOLDEF needs a name, so its elements are not used");
            continue;
        }
        if (line.keyword === "SYMBOL" || line.keyword.startsWith("SYMBOL/")) {
            const align = alignOf(line);
            if (align === undefined)
                continue;
            const written = line.fields[1] ?? "";
            const at = pointAt(line, 2);
            if (!written || !at) {
                (0, topsky_lexer_1.warn)(line, "SYMBOL needs a symbol name and coordinates or a name the sector file holds");
                continue;
            }
            const labelIndex = 2 + at.fields;
            const after = line.fields.length - labelIndex;
            if (after !== 0 && after !== 1 && after !== 3) {
                (0, topsky_lexer_1.warn)(line, "SYMBOL needs a label and two offsets, or nothing after its position");
                continue;
            }
            if (after === 1)
                (0, topsky_lexer_1.warn)(line, "SYMBOL has a label and no offsets, so the label is drawn at the symbol");
            const offset = after === 3 ? (0, topsky_map_text_1.parseOffset)(line, labelIndex + 1) : null;
            if (offset === undefined)
                continue;
            const defined = symbolNames.get(written.toLowerCase()) ?? topSkySymbolOf(line, written);
            if (!lineColourNamed)
                warnNoColourOnce(line);
            const text = line.fields[labelIndex] ?? "";
            pushPoint(at.at, {
                symbol: defined ?? written,
                ...(lineColour ? { lineStyle: { color: lineColour } } : {}),
                ...(text ? { text: label(text), ...textStyleNow(align, offset) } : {}),
            });
            continue;
        }
        if (line.keyword === "COLORDEF") {
            const colorDef = (0, topsky_helper_1.parseColorDef)(raw);
            if (colorDef) {
                colourDefs.set(colorDef[0], colorDef[1]);
            }
            else {
                (0, topsky_lexer_1.warn)(line, "COLORDEF needs a name and three components");
            }
            continue;
        }
        if (line.keyword === "LINESTYLEDEF") {
            const defined = (0, topsky_map_styles_1.parseLineStyleDef)(line);
            if (defined)
                lineStyleDefs.set(defined[0], defined[1]);
            continue;
        }
        if (line.keyword === "STYLE") {
            // What is already drawn keeps the style it was drawn in.
            flushLines();
            const { style, width } = (0, topsky_map_styles_1.parseStyle)(line, lineStyleDefs);
            lineDash = style;
            lineWidth = width;
            continue;
        }
        if (line.keyword === "ZOOM") {
            // What is already drawn keeps the limits it was drawn under.
            flushLines();
            const zoom = Number(line.fields[1]);
            if (!Number.isFinite(zoom) || zoom === 0) {
                (0, topsky_lexer_1.warn)(line, "ZOOM needs a number of pixels per nautical mile, positive or negative");
            }
            else if (zoom > 0) {
                minPixelsPerNm = Math.max(minPixelsPerNm ?? 0, zoom);
            }
            else {
                maxPixelsPerNm = Math.min(maxPixelsPerNm ?? Infinity, -zoom);
            }
            continue;
        }
        if (line.keyword === "TEXTALIGN") {
            const align = (0, topsky_map_text_1.parseTextAlign)(line, line.fields[1] ?? "");
            if (align === undefined)
                continue;
            if (currentHeader)
                textAlign = align;
            else
                fileAlign = textAlign = align;
            continue;
        }
        if (line.keyword === "FONTSIZE") {
            const size = (0, topsky_map_text_1.parseFontSize)(line);
            if (size !== undefined)
                fontSize = size;
            continue;
        }
        if (line.keyword === "FONTSTYLE") {
            const style = (0, topsky_map_text_1.parseFontStyle)(line);
            if (style !== undefined)
                fontStyle = style;
            continue;
        }
        if (line.keyword === "TEXT" || line.keyword.startsWith("TEXT/")) {
            const align = alignOf(line);
            if (align === undefined)
                continue;
            const at = pointAt(line, 1);
            if (!at) {
                (0, topsky_lexer_1.warn)(line, "TEXT holds neither coordinates nor a name the sector file holds");
                continue;
            }
            const labelIndex = 1 + at.fields;
            const after = line.fields.length - labelIndex - 1;
            if (after !== 0 && after !== 2) {
                (0, topsky_lexer_1.warn)(line, "TEXT needs a label, then two offsets or none");
                continue;
            }
            const offset = (0, topsky_map_text_1.parseOffset)(line, labelIndex + 1);
            if (offset === undefined)
                continue;
            const text = line.fields[labelIndex] ?? "";
            if (!text) {
                (0, topsky_lexer_1.warn)(line, "TEXT has no label, so it draws nothing");
                continue;
            }
            if (!lineColourNamed)
                warnNoColourOnce(line);
            pushPoint(at.at, { text: label(text), ...textStyleNow(align, offset) });
            continue;
        }
        if (line.keyword === "MAP") {
            closeMap();
            currentMap.name = line.fields.slice(1).join(":").trim();
            currentMap.line = line;
            currentHeader = line;
            continue;
        }
        if (line.keyword === "LAYER") {
            const order = Number(line.fields[1]);
            if (Number.isInteger(order) && order !== 0 && Math.abs(order) <= 999) {
                currentMap.order = order;
            }
            else {
                (0, topsky_lexer_1.warn)(line, "LAYER needs a whole number from -999 to -1 or 1 to 999, so the map stays in layer 1");
            }
            continue;
        }
        if (line.keyword === "FOLDER") {
            currentMap.folder = line.fields.slice(1).join(":").trim();
            continue;
        }
        if (line.keyword === "OTHER_MAP_ACT") {
            if (currentHeader)
                currentMap.otherMapActs = [...(currentMap.otherMapActs ?? []), line];
            else
                (0, topsky_lexer_1.warn)(line, "OTHER_MAP_ACT comes before any MAP line, so it activates nothing");
            continue;
        }
        if (line.keyword === "OVERRIDE_SCT_MAP") {
            result.overrides.push(line);
            continue;
        }
        if (SCOPE_KEYWORDS.has(line.keyword)) {
            scopeLines.push(line);
            continue;
        }
        if (line.keyword === "HIDDEN") {
            if (currentHeader)
                hiddenLine = line;
            else
                (0, topsky_lexer_1.warn)(line, "HIDDEN comes before any MAP line, so it hides nothing");
            continue;
        }
        if (line.keyword === "ACTIVE") {
            if (currentHeader) {
                currentAutomatic = true;
                arms.push({ lines: [line], rules: [(0, topsky_show_when_1.parseMapActive)(line, activation)] });
            }
            continue;
        }
        if (line.keyword === "AND_ACTIVE") {
            const arm = arms.at(-1);
            if (!currentHeader)
                continue;
            if (!arm) {
                (0, topsky_lexer_1.warn)(line, "AND_ACTIVE comes before any ACTIVE line of its map, so it is not read");
                continue;
            }
            arm.lines.push(line);
            arm.rules.push((0, topsky_show_when_1.parseMapActive)(line, activation));
            continue;
        }
        if (line.keyword === "COLOR") {
            // What is already drawn keeps the colour it was drawn in.
            flushLines();
            // COLOR:Line[:Fill[:FillBackground]]. An empty name leaves that colour as it was, and a
            // fill that is not given at all is the line colour.
            const [lineName, fillName, fillBackgroundName] = line.fields.slice(1);
            if (lineName) {
                lineColour = resolveColour(line, lineName);
                lineColourNamed = true;
            }
            if (fillName) {
                fillColour = resolveColour(line, fillName);
                fillColourNamed = true;
            }
            else if (fillName === undefined && lineName) {
                fillColour = lineColour;
                fillColourNamed = true;
            }
            if (fillBackgroundName)
                fillBackground = resolveColour(line, fillBackgroundName);
            continue;
        }
        if (line.keyword === "COORD") {
            if (!currentLineString) {
                currentLineString = { type: "LineString", coordinates: [] };
                currentLineStringStart = line;
            }
            if (line.fields.length !== 3 && line.fields.length !== 2) {
                (0, topsky_lexer_1.warn)(line, "COORD needs a latitude and a longitude, or one position");
                continue;
            }
            const at = pointAt(line, 1);
            if (at && at.fields === line.fields.length - 1) {
                currentLineString.coordinates.push(at.at);
            }
            else if (!at) {
                (0, topsky_lexer_1.warn)(line, "COORD holds neither coordinates nor a name the sector file holds");
            }
            else {
                (0, topsky_lexer_1.warn)(line, "COORD needs a latitude and a longitude, or one position");
            }
            continue;
        }
        if (topsky_map_coords_1.COORD_GENERATORS.has(line.keyword)) {
            if (!currentLineString) {
                currentLineString = { type: "LineString", coordinates: [] };
                currentLineStringStart = line;
            }
            const last = currentLineString.coordinates.at(-1);
            for (const vertex of (0, topsky_map_coords_1.generatedVertices)(line, last ? (0, topsky_coords_1.fromMercator)(last) : null, positionAt) ?? []) {
                const at = (0, topsky_coords_1.toMercator)(vertex);
                if (at)
                    currentLineString.coordinates.push(at);
                else
                    (0, topsky_lexer_1.warn)(line, `${line.keyword} reaches ${vertex.lat.toFixed(4)}, ${vertex.lon.toFixed(4)}, which cannot be drawn, so that vertex is left out`);
            }
            continue;
        }
        if (line.keyword === "COORDLINE") {
            if (currentLineString) {
                if (!lineColourNamed && currentLineString.coordinates.length > 0)
                    warnNoColourOnce(line);
                const reset = (0, topsky_helper_1.pushFeatureIfValid)(currentLineString, null, lineDrawnNow(), currentMap);
                currentLineString = reset.lineString;
            }
            continue;
        }
        if (line.keyword === "COORDPOLY") {
            if (currentLineString && currentLineString.coordinates.length > 0) {
                if (!lineColourNamed && !fillColourNamed)
                    warnNoColourOnce(line);
                // LINEs drawn before the polygon are written before it, not lost with its vertices.
                (0, topsky_helper_1.pushFeatureIfValid)(null, currentMultiLineString, lineDrawnNow(), currentMap);
                // The edge is the polygon's own lineStyle, so it is drawn only in a colour this map named.
                const pattern = (0, topsky_map_styles_1.parseFillPattern)(line);
                const fillStyle = pattern
                    ? { ...(fillColour ? { color: fillColour } : {}), ...pattern, ...(fillBackground ? { backgroundColor: fillBackground } : {}) }
                    : null;
                currentMap.featureCollection.features.push({
                    type: "Feature",
                    geometry: { type: "Polygon", coordinates: [currentLineString.coordinates] },
                    properties: {
                        name: currentMap.name,
                        type: currentMap.folder,
                        uuid: (0, topsky_helper_1.getUUID)(currentMap),
                        ...(lineColour ? { lineStyle: lineStyleNow() } : {}),
                        ...filterNow(),
                        ...(fillStyle && Object.keys(fillStyle).length > 0 ? { fillStyle } : {}),
                    },
                });
                currentLineString = null;
                currentMultiLineString = null;
            }
            continue;
        }
        if (line.keyword === "LINE") {
            if (!currentMultiLineString) {
                currentMultiLineString = { type: "MultiLineString", coordinates: [] };
            }
            // A trailing separator leaves one empty field behind the two pairs.
            const fields = line.fields.length === 6 && line.fields[5] === "" ? line.fields.slice(0, 5) : line.fields;
            if (fields.length !== 5 && fields.length !== 3) {
                (0, topsky_lexer_1.warn)(line, "LINE needs two coordinate pairs or two positions");
                continue;
            }
            const from = pointAt(line, 1);
            const to = from ? pointAt(line, 1 + from.fields) : null;
            if (from && to && 1 + from.fields + to.fields === fields.length) {
                if (!lineColourNamed)
                    warnNoColourOnce(line);
                currentMultiLineString.coordinates.push([from.at, to.at]);
            }
            else {
                (0, topsky_lexer_1.warn)(line, "LINE holds neither coordinates nor names the sector file holds");
            }
            continue;
        }
        if (line.keyword === "FILTER_ASR" || line.keyword === "ASRDATA") {
            // What is already drawn keeps the tags it was drawn under.
            flushLines();
            asrTags = asrTagsOf(line);
            continue;
        }
        if (line.keyword === "SCTFILEDATA" || line.keyword === "SCTFILEDATA/MONO" || line.keyword === "SCTDATA") {
            if (!currentHeader)
                continue;
            if (line.keyword === "SCTFILEDATA/MONO") {
                (0, topsky_lexer_1.warn)(line, "SCTFILEDATA/MONO is read as SCTFILEDATA: an included item draws in its own colours, not this map's");
            }
            for (const uuid of includedBy(line, sectorItems)) {
                if (!includes.includes(uuid))
                    includes.push(uuid);
            }
            continue;
        }
        // The package's own sector file is the one SCTFILEDATA reads.
        if (line.keyword === "SCTFILEPATH")
            continue;
        if (line.keyword === "FILTER_ID" || line.keyword === "FILTER_CALLSIGN") {
            // What is already drawn keeps the filters it was drawn under; a filter replaces only its own kind.
            flushLines();
            const condition = (0, topsky_show_when_1.filterConditionOf)(line, activation);
            if (line.keyword === "FILTER_ID")
                idFilter = condition;
            else
                callsignFilter = condition;
            continue;
        }
        if (line.keyword === "FILTER_ASR_OFF" || line.keyword === "FILTER_ID_OFF" || line.keyword === "FILTER_CALLSIGN_OFF" || line.keyword === "FILTERS_OFF") {
            flushLines();
            if (line.keyword === "FILTER_ASR_OFF" || line.keyword === "FILTERS_OFF")
                asrTags = null;
            if (line.keyword === "FILTER_ID_OFF" || line.keyword === "FILTERS_OFF")
                idFilter = null;
            if (line.keyword === "FILTER_CALLSIGN_OFF" || line.keyword === "FILTERS_OFF")
                callsignFilter = null;
            continue;
        }
        (0, topsky_lexer_1.warn)(line, `"${line.fields[0]}" is not a TopSky maps keyword, so the line is not read`);
    }
    finishSymbol();
    closeMap();
    if (scopeLines.length > 0) {
        (0, topsky_lexer_1.warn)(scopeLines[0], `${scopeLines.length} GLOBAL, SCREEN-SPECIFIC, DEFAULT_GLOBAL or DEFAULT_SCREEN-SPECIFIC lines in this file write nothing: every NeoRadar map item is shown per view`);
    }
    return result;
}
// One SCTFILEDATA line's items, "Type" for every item of that type; none, after a warning naming why.
function includedBy(line, sectorItems) {
    const target = line.fields.slice(1).join(":").trim();
    const split = target.indexOf("\\");
    const type = split < 0 ? target : target.slice(0, split);
    const name = split < 0 ? null : target.slice(split + 1);
    const uuids = sectorItems(type, name);
    if (uuids === null) {
        (0, topsky_lexer_1.warn)(line, `${line.fields[0]} names "${type}", a type no sector-file dataset holds, so nothing is included`);
        return [];
    }
    if (uuids.length === 0) {
        (0, topsky_lexer_1.warn)(line, `${line.fields[0]} names "${target}", which the sector file does not hold, so nothing is included`);
    }
    return uuids;
}
/**
 * A FILTER_ASR line's list as tags: lowercased, each once, in order. ASRDATA:* clears them, read
 * from the one UK use and the guide calling ASRDATA the old spelling; null after a warning for none.
 */
function asrTagsOf(line) {
    const list = line.fields.slice(1).join(":").trim();
    if (list === "*")
        return null;
    const tags = [...new Set(list.split(",").map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.length > 0))];
    if (tags.length === 0) {
        (0, topsky_lexer_1.warn)(line, `${line.fields[0]} names no item, so what follows carries no tags`);
        return null;
    }
    return tags;
}
// TopSkyMapsLocal.txt is TopSky's LMAPS folder, whatever FOLDER its maps name.
exports.LOCAL_MAPS_FILE = "topskymapslocal.txt";
exports.LOCAL_LAYER_NAME = "LMAPS";
exports.LOCAL_LAYER_SLUG = "local";
/**
 * Merges every converted map into the layer its folder names, one item row per map. Two folders
 * whose slugs are the same would write one file, so neither is written and both are named; two
 * maps whose uuids are the same would be one item, so neither is written and both are named.
 */
function buildMapLayers(files) {
    const result = { layers: [], refusedFolders: [], refusedMaps: [], mapsOf: new Map() };
    const collided = refuseCollidingMaps(files, result);
    const byName = new Map();
    for (const { file, version, maps, symbols = {} } of files) {
        const local = file.toLowerCase() === exports.LOCAL_MAPS_FILE;
        for (const map of maps) {
            const uuid = (0, topsky_helper_1.getUUID)(map);
            if (collided.has(uuid))
                continue;
            result.mapsOf.set(uuid, [...(result.mapsOf.get(uuid) ?? []), map]);
            const name = local ? exports.LOCAL_LAYER_NAME : map.folder;
            let layer = byName.get(name);
            if (!layer) {
                layer = { slug: local ? exports.LOCAL_LAYER_SLUG : (0, layer_file_1.layerSlug)(name), name, file, version, symbols: {}, items: [], features: [] };
                byName.set(name, layer);
            }
            if (!layer.items.some((item) => item.uuid === uuid)) {
                layer.items.push({
                    uuid,
                    name: map.name,
                    ...(map.order !== undefined ? { order: map.order } : {}),
                    ...(map.showWhen !== undefined ? { showWhen: map.showWhen } : {}),
                    ...(map.includes ? { includes: map.includes } : {}),
                    ...(map.listed === false ? { listed: false } : {}),
                });
            }
            layer.features.push(...map.featureCollection.features);
            for (const feature of map.featureCollection.features) {
                const named = feature.properties?.symbol;
                if (typeof named === "string" && symbols[named] && !layer.symbols[named])
                    layer.symbols[named] = symbols[named];
            }
        }
    }
    const bySlug = new Map();
    for (const layer of byName.values())
        bySlug.set(layer.slug, [...(bySlug.get(layer.slug) ?? []), layer]);
    for (const [slug, layers] of bySlug) {
        if (layers.length === 1) {
            result.layers.push(layers[0]);
            continue;
        }
        for (const layer of layers)
            for (const item of layer.items)
                result.mapsOf.delete(item.uuid);
        const names = layers.map((layer) => `"${layer.name}"`).join(" and ");
        (0, logger_1.logTopSkyParsingWarning)(layers[0].file, 0, "", `folders ${names} would both be written as ${layer_file_1.MAPS_FOLDER}/${slug}.geojson, so neither is written; rename one`);
        result.refusedFolders.push(...layers.map((layer) => layer.name));
    }
    return result;
}
// The uuids two differently named maps share, each warned about once with both names.
function refuseCollidingMaps(files, result) {
    const owners = new Map();
    for (const { file, maps } of files) {
        for (const map of maps) {
            const uuid = (0, topsky_helper_1.getUUID)(map);
            const who = `${map.folder}\\${map.name}`;
            const owner = owners.get(uuid) ?? { file, maps: [] };
            if (!owner.maps.includes(who))
                owner.maps.push(who);
            owners.set(uuid, owner);
        }
    }
    const collided = new Set();
    for (const [uuid, owner] of owners) {
        if (owner.maps.length < 2)
            continue;
        collided.add(uuid);
        result.refusedMaps.push(...owner.maps);
        const names = owner.maps.map((who) => `"${who}"`).join(" and ");
        (0, logger_1.logTopSkyParsingWarning)(owner.file, 0, "", `maps ${names} would both be the item ${uuid}, so neither is written; rename one`);
    }
    return collided;
}
// TopSky's //VERSION: line, which a map's <VersionString> is replaced by.
function versionOf(content) {
    const match = /^\s*\/\/VERSION:(.*)$/m.exec(content);
    return match ? match[1].trim() || null : null;
}
//# sourceMappingURL=topsky-maps.js.map