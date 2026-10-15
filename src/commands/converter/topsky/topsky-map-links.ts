import { TopSkyMap } from "../topsky-helper";
import { warn } from "./topsky-lexer";
import { MapLayer, MapLayersResult } from "./topsky-maps";
import { folderKey, SECTOR_FOLDERS, SPECIAL_FOLDERS, SectorLayers } from "./topsky-sector-layers";

/**
 * What a map says of other items once every map is built: a map in a special folder is included
 * by the sector-file item of its name.
 */
export function linkMapItems(built: MapLayersResult, sectorLayers: SectorLayers): void {
  for (const layer of built.layers) {
    if (SPECIAL_FOLDERS.has(folderKey(layer.name))) attachToSectorItems(layer, built.mapsOf, sectorLayers);
  }
}

// TopSky draws a special folder's map with the sector-file item of the same name, and lists it nowhere.
function attachToSectorItems(layer: MapLayer, mapsOf: Map<string, TopSkyMap[]>, sectorLayers: SectorLayers): void {
  const sectorLayer = SECTOR_FOLDERS[folderKey(layer.name)];
  for (const item of layer.items) {
    const line = mapsOf.get(item.uuid)?.[0]?.line;
    const matches = sectorLayers.find(sectorLayer, item.name);
    if (matches === null || matches.length === 0) {
      const why = matches === null ? `there is no datasets/${sectorLayer}.geojson` : `datasets/${sectorLayer}.geojson holds no item of that name`;
      if (line) warn(line, `map "${item.name}" in folder "${layer.name}" is drawn with the sector-file item of its name, and ${why}, so only a profile row shows it`);
      continue;
    }
    for (const match of matches) sectorLayers.include(sectorLayer, match.uuid, item.uuid);
  }
}
