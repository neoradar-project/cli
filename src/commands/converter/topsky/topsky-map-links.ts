import { TopSkyMap } from "../topsky-helper";
import { LayerItem } from "../../../helper/layer-file";
import { TopSkyLine, warn } from "./topsky-lexer";
import { MapLayer, MapLayersResult } from "./topsky-maps";
import { folderKey, SECTOR_FOLDERS, SPECIAL_FOLDERS, SectorLayers } from "./topsky-sector-layers";

/**
 * What a map says of other items once every map is built: a map in a special folder is included
 * by the sector-file item of its name, and OVERRIDE_SCT_MAP leaves the items it names unlisted.
 */
export function linkMapItems(built: MapLayersResult, sectorLayers: SectorLayers, overrides: TopSkyLine[]): void {
  for (const layer of built.layers) {
    if (SPECIAL_FOLDERS.has(folderKey(layer.name))) attachToSectorItems(layer, built.mapsOf, sectorLayers);
  }
  for (const line of overrides) unlistOverridden(line, built.layers, sectorLayers);
  for (const layer of built.layers) layer.items = layer.items.map(orderedItem);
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

// OVERRIDE_SCT_MAP:Folder[\Map]: a sector-file folder of the Maps Window, else a TopSky map folder.
function unlistOverridden(line: TopSkyLine, layers: MapLayer[], sectorLayers: SectorLayers): void {
  const target = splitTarget(line);
  if (!target) return;
  const sectorLayer = SECTOR_FOLDERS[folderKey(target.folder)];
  if (sectorLayer) {
    const items = target.map === null ? sectorLayers.items(sectorLayer) : sectorLayers.find(sectorLayer, target.map);
    if (items === null) {
      warn(line, `OVERRIDE_SCT_MAP names the sector-file folder "${target.folder}", and there is no datasets/${sectorLayer}.geojson, so nothing is unlisted`);
      return;
    }
    if (items.length === 0) {
      warn(line, `OVERRIDE_SCT_MAP names "${target.text}", which datasets/${sectorLayer}.geojson does not hold, so nothing is unlisted`);
      return;
    }
    for (const item of items) sectorLayers.unlist(sectorLayer, item.uuid);
    return;
  }

  const items = mapItemsNamed(layers, target.folder, target.map);
  if (items.length === 0) {
    warn(line, `OVERRIDE_SCT_MAP names "${target.text}", which is no sector-file folder and no map or folder of the maps files, so nothing is unlisted`);
    return;
  }
  for (const item of items) item.listed = false;
}

export interface MapTarget {
  text: string;
  folder: string;
  // Null for the whole folder.
  map: string | null;
}

/** A Folder or Folder\Map field from field 1 on (or `from`), or null after a warning for none. */
export function splitTarget(line: TopSkyLine, from = 1): MapTarget | null {
  const text = line.fields.slice(from).join(":").trim();
  const split = text.indexOf("\\");
  const folder = (split < 0 ? text : text.slice(0, split)).trim();
  const map = split < 0 ? null : text.slice(split + 1).trim();
  if (!folder || map === "") {
    warn(line, `${line.fields[0]} needs a folder, or a folder and a map name after a backslash, so the line is not read`);
    return null;
  }
  return { text, folder, map };
}

/** The items of the map layer named so, every one for a folder alone, else those of the map's name; case aside. */
export function mapItemsNamed(layers: MapLayer[], folder: string, map: string | null): LayerItem[] {
  const layer = layers.find((candidate) => folderKey(candidate.name) === folderKey(folder));
  if (!layer) return [];
  if (map === null) return layer.items;
  return layer.items.filter((item) => item.name.toLowerCase() === map.toLowerCase());
}

function orderedItem(item: LayerItem): LayerItem {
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
