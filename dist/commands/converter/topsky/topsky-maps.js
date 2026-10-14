"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LOCAL_LAYER_SLUG = exports.LOCAL_LAYER_NAME = exports.LOCAL_MAPS_FILE = exports.AUTO_FOLDER = void 0;
exports.parseMaps = parseMaps;
exports.buildMapLayers = buildMapLayers;
const geo_helper_1 = require("../../../helper/geo-helper");
const topsky_helper_1 = require("../topsky-helper");
const topsky_lexer_1 = require("./topsky-lexer");
const layer_file_1 = require("../../../helper/layer-file");
const logger_1 = require("../../../helper/logger");
const topsky_plugin_colours_1 = require("./topsky-plugin-colours");
const topsky_settings_1 = require("./topsky-settings");
// The folder TopSky itself gives an automatically activating map that names none.
exports.AUTO_FOLDER = "AUTO";
/**
 * The map conversion: the eight keywords it has always read (COLORDEF, MAP, FOLDER, COLOR, COORD,
 * COORDLINE, COORDPOLY, LINE), plus ACTIVE only as far as knowing that a map has one. The
 * conditional map system (the ACTIVE rules themselves, ZOOM, LAYER, STYLE, SYMBOL, TEXT, ASRDATA,
 * SCTFILEDATA) is its own roadmap and still lands nowhere; this file is where it will go.
 */
function parseMaps(file, content, settings = (0, topsky_settings_1.emptySettings)()) {
    const result = {
        maps: [],
        refused: 0,
        colours: { colordef: 0, settings: 0, pluginDefault: 0, unknown: 0 },
    };
    const colourDefs = new Map();
    const warnedUnreadable = new Set();
    let currentMap = (0, topsky_helper_1.createEmptyMap)();
    let currentHeader = null;
    let currentAutomatic = false;
    // null draws with no colour of its own: none named yet in this map, or a name nothing defines.
    let lineColour = null;
    let fillColour = null;
    let lineColourNamed = false;
    let fillColourNamed = false;
    let warnedNoColour = false;
    let currentLineString = null;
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
        const reset = (0, topsky_helper_1.pushFeatureIfValid)(currentLineString, currentMultiLineString, lineColour, currentMap);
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
        // A map that drew nothing is not written; SYMBOL and TEXT are not read yet.
        (0, topsky_helper_1.pushMapIfValid)(currentMap, result.maps);
        currentMap = (0, topsky_helper_1.createEmptyMap)();
        currentHeader = null;
        currentAutomatic = false;
        lineColour = null;
        fillColour = null;
        lineColourNamed = false;
        fillColourNamed = false;
        warnedNoColour = false;
    };
    for (const line of (0, topsky_lexer_1.lex)(file, content)) {
        const raw = line.raw;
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
        if (line.keyword === "MAP") {
            closeMap();
            currentMap.name = line.fields.slice(1).join(":").trim();
            currentHeader = line;
            continue;
        }
        if (line.keyword === "FOLDER") {
            currentMap.folder = line.fields.slice(1).join(":").trim();
            continue;
        }
        if (line.keyword === "ACTIVE") {
            if (currentHeader)
                currentAutomatic = true;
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
            // The hatch background is not written yet; the name is still checked.
            if (fillBackgroundName)
                resolveColour(line, fillBackgroundName);
            continue;
        }
        if (line.keyword === "COORD") {
            if (!currentLineString) {
                currentLineString = { type: "LineString", coordinates: [] };
                currentLineStringStart = line;
            }
            if (line.fields.length !== 3) {
                (0, topsky_lexer_1.warn)(line, "COORD needs a latitude and a longitude");
                continue;
            }
            const cartesian = geo_helper_1.geoHelper.convertESEGeoCoordinatesToCartesian(line.fields[1], line.fields[2]);
            if (cartesian) {
                currentLineString.coordinates.push(cartesian);
            }
            else {
                (0, topsky_lexer_1.warn)(line, "COORD holds coordinates that cannot be read");
            }
            continue;
        }
        if (line.keyword === "COORDLINE") {
            if (currentLineString) {
                if (!lineColourNamed && currentLineString.coordinates.length > 0)
                    warnNoColourOnce(line);
                const reset = (0, topsky_helper_1.pushFeatureIfValid)(currentLineString, null, lineColour, currentMap);
                currentLineString = reset.lineString;
            }
            continue;
        }
        if (line.keyword === "COORDPOLY") {
            if (currentLineString && currentLineString.coordinates.length > 0) {
                if (!lineColourNamed && !fillColourNamed)
                    warnNoColourOnce(line);
                currentMap.featureCollection.features.push({
                    type: "Feature",
                    geometry: { type: "Polygon", coordinates: [currentLineString.coordinates] },
                    properties: {
                        name: currentMap.name,
                        type: currentMap.folder,
                        uuid: (0, topsky_helper_1.getUUID)(currentMap),
                        ...(lineColour ? { lineStyle: { color: lineColour } } : {}),
                        ...(fillColour ? { fillStyle: { color: fillColour } } : {}),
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
            if (fields.length !== 5) {
                (0, topsky_lexer_1.warn)(line, "LINE needs two coordinate pairs");
                continue;
            }
            const from = geo_helper_1.geoHelper.convertESEGeoCoordinatesToCartesian(fields[1], fields[2]);
            const to = geo_helper_1.geoHelper.convertESEGeoCoordinatesToCartesian(fields[3], fields[4]);
            if (from && to) {
                if (!lineColourNamed)
                    warnNoColourOnce(line);
                currentMultiLineString.coordinates.push([from, to]);
            }
            else {
                (0, topsky_lexer_1.warn)(line, "LINE holds coordinates that cannot be read");
            }
            continue;
        }
    }
    closeMap();
    return result;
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
    const result = { layers: [], refusedFolders: [], refusedMaps: [] };
    const collided = refuseCollidingMaps(files, result);
    const byName = new Map();
    for (const { file, version, maps } of files) {
        const local = file.toLowerCase() === exports.LOCAL_MAPS_FILE;
        for (const map of maps) {
            const uuid = (0, topsky_helper_1.getUUID)(map);
            if (collided.has(uuid))
                continue;
            const name = local ? exports.LOCAL_LAYER_NAME : map.folder;
            let layer = byName.get(name);
            if (!layer) {
                layer = { slug: local ? exports.LOCAL_LAYER_SLUG : (0, layer_file_1.layerSlug)(name), name, file, version, items: [], features: [] };
                byName.set(name, layer);
            }
            if (!layer.items.some((item) => item.uuid === uuid))
                layer.items.push({ uuid, name: map.name });
            layer.features.push(...map.featureCollection.features);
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
//# sourceMappingURL=topsky-maps.js.map