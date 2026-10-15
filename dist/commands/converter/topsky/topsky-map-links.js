"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.linkMapItems = linkMapItems;
const topsky_lexer_1 = require("./topsky-lexer");
const topsky_sector_layers_1 = require("./topsky-sector-layers");
/**
 * What a map says of other items once every map is built: a map in a special folder is included
 * by the sector-file item of its name.
 */
function linkMapItems(built, sectorLayers) {
    for (const layer of built.layers) {
        if (topsky_sector_layers_1.SPECIAL_FOLDERS.has((0, topsky_sector_layers_1.folderKey)(layer.name)))
            attachToSectorItems(layer, built.mapsOf, sectorLayers);
    }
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
//# sourceMappingURL=topsky-map-links.js.map