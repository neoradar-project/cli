"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.linkMapItems = linkMapItems;
exports.splitTarget = splitTarget;
exports.mapItemsNamed = mapItemsNamed;
const topsky_lexer_1 = require("./topsky-lexer");
const topsky_sector_layers_1 = require("./topsky-sector-layers");
/**
 * What a map says of other items once every map is built: a map in a special folder is included
 * by the sector-file item of its name, and OVERRIDE_SCT_MAP leaves the items it names unlisted.
 */
function linkMapItems(built, sectorLayers, overrides) {
    for (const layer of built.layers) {
        if (topsky_sector_layers_1.SPECIAL_FOLDERS.has((0, topsky_sector_layers_1.folderKey)(layer.name)))
            attachToSectorItems(layer, built.mapsOf, sectorLayers);
    }
    for (const line of overrides)
        unlistOverridden(line, built.layers, sectorLayers);
    for (const layer of built.layers)
        layer.items = layer.items.map(orderedItem);
}
// TopSky draws a special folder's map with the sector-file item of the same name, and lists it nowhere.
function attachToSectorItems(layer, mapsOf, sectorLayers) {
    const sectorLayer = topsky_sector_layers_1.SECTOR_FOLDERS[(0, topsky_sector_layers_1.folderKey)(layer.name)];
    for (const item of layer.items) {
        const line = mapsOf.get(item.uuid)?.[0]?.line;
        const matches = sectorLayers.find(sectorLayer, item.name);
        if (matches === null || matches.length === 0) {
            const why = matches === null ? `there is no datasets/${sectorLayer}.geojson` : `datasets/${sectorLayer}.geojson holds no item of that name`;
            if (line)
                (0, topsky_lexer_1.warn)(line, `map "${item.name}" in folder "${layer.name}" is drawn with the sector-file item of its name, and ${why}, so only a profile row shows it`);
            continue;
        }
        for (const match of matches)
            sectorLayers.include(sectorLayer, match.uuid, item.uuid);
    }
}
// OVERRIDE_SCT_MAP:Folder[\Map]: a sector-file folder of the Maps Window, else a TopSky map folder.
function unlistOverridden(line, layers, sectorLayers) {
    const target = splitTarget(line);
    if (!target)
        return;
    const sectorLayer = topsky_sector_layers_1.SECTOR_FOLDERS[(0, topsky_sector_layers_1.folderKey)(target.folder)];
    if (sectorLayer) {
        const items = target.map === null ? sectorLayers.items(sectorLayer) : sectorLayers.find(sectorLayer, target.map);
        if (items === null) {
            (0, topsky_lexer_1.warn)(line, `OVERRIDE_SCT_MAP names the sector-file folder "${target.folder}", and there is no datasets/${sectorLayer}.geojson, so nothing is unlisted`);
            return;
        }
        if (items.length === 0) {
            (0, topsky_lexer_1.warn)(line, `OVERRIDE_SCT_MAP names "${target.text}", which datasets/${sectorLayer}.geojson does not hold, so nothing is unlisted`);
            return;
        }
        for (const item of items)
            sectorLayers.unlist(sectorLayer, item.uuid);
        return;
    }
    const items = mapItemsNamed(layers, target.folder, target.map);
    if (items.length === 0) {
        (0, topsky_lexer_1.warn)(line, `OVERRIDE_SCT_MAP names "${target.text}", which is no sector-file folder and no map or folder of the maps files, so nothing is unlisted`);
        return;
    }
    for (const item of items)
        item.listed = false;
}
/** A Folder or Folder\Map field from field 1 on (or `from`), or null after a warning for none. */
function splitTarget(line, from = 1) {
    const text = line.fields.slice(from).join(":").trim();
    const split = text.indexOf("\\");
    const folder = (split < 0 ? text : text.slice(0, split)).trim();
    const map = split < 0 ? null : text.slice(split + 1).trim();
    if (!folder || map === "") {
        (0, topsky_lexer_1.warn)(line, `${line.fields[0]} needs a folder, or a folder and a map name after a backslash, so the line is not read`);
        return null;
    }
    return { text, folder, map };
}
/** The items of the map layer named so, every one for a folder alone, else those of the map's name; case aside. */
function mapItemsNamed(layers, folder, map) {
    const layer = layers.find((candidate) => (0, topsky_sector_layers_1.folderKey)(candidate.name) === (0, topsky_sector_layers_1.folderKey)(folder));
    if (!layer)
        return [];
    if (map === null)
        return layer.items;
    return layer.items.filter((item) => item.name.toLowerCase() === map.toLowerCase());
}
function orderedItem(item) {
    const { uuid, name, order, showWhen, includes, listed, ...rest } = item;
    return {
        uuid,
        name,
        ...rest,
        ...(order !== undefined ? { order } : {}),
        ...(showWhen !== undefined ? { showWhen } : {}),
        ...(includes ? { includes } : {}),
        ...(listed === false ? { listed } : {}),
    };
}
//# sourceMappingURL=topsky-map-links.js.map