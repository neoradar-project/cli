import fs from "fs";
import path from "path";

import { TopSkyMap } from "../topsky-helper";
import { LayerItem, MAPS_FOLDER } from "../../../helper/layer-file";
import { Condition } from "./topsky-show-when";
import { TopSkyLine, warn } from "./topsky-lexer";
import { MapLayer, MapLayersResult } from "./topsky-maps";
import { folderKey, SECTOR_FOLDERS, SPECIAL_FOLDERS, SectorLayers } from "./topsky-sector-layers";

/**
 * What a map says of other items once every map is built: a map in a special folder is included
 * by the sector-file item of its name, OVERRIDE_SCT_MAP leaves the items it names unlisted, and
 * OTHER_MAP_ACT includes the maps it names or, with !, shows them while this one is not shown.
 * `order` is each layer's place in the order the client judges layers in, null when unknown.
 */
export function linkMapItems(built: MapLayersResult, sectorLayers: SectorLayers, overrides: TopSkyLine[], order: Map<string, number> | null): void {
  for (const layer of built.layers) {
    if (SPECIAL_FOLDERS.has(folderKey(layer.name))) attachToSectorItems(layer, built.mapsOf, sectorLayers);
  }
  for (const line of overrides) unlistOverridden(line, built.layers, sectorLayers);
  activateOtherMaps(built, order);
  for (const layer of built.layers) layer.items = layer.items.map(orderedItem);
}

/**
 * Each map layer's place in the order the client judges items: the package manifest's mapLayers
 * order, then the layers it does not list yet in file name order, as the indexer appends them.
 * Null when the package has no manifest.json, so nothing says which is judged first.
 */
export function judgedOrder(datasetsPath: string, layers: MapLayer[]): Map<string, number> | null {
  const manifestPath = path.join(datasetsPath, "..", "manifest.json");
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { mapLayers?: { source?: string }[] };
  const listed = (manifest.mapLayers ?? []).map((layer) => layer.source);
  const order = new Map<string, number>();
  const unlisted: string[] = [];
  for (const layer of layers) {
    const at = listed.indexOf(`${MAPS_FOLDER}/${layer.slug}`);
    if (at >= 0) order.set(layer.slug, at);
    else unlisted.push(layer.slug);
  }
  unlisted.sort((a, b) => (`${a}.geojson` < `${b}.geojson` ? -1 : 1));
  unlisted.forEach((slug, index) => order.set(slug, listed.length + index));
  return order;
}

interface Placed {
  item: LayerItem;
  layer: MapLayer;
  index: number;
}

// OTHER_MAP_ACT:=|!:Folder[\Map]. = is the other maps included; ! is them shown while this is not.
function activateOtherMaps(built: MapLayersResult, order: Map<string, number> | null): void {
  const placed = new Map<string, Placed>();
  for (const layer of built.layers) layer.items.forEach((item, index) => placed.set(item.uuid, { item, layer, index }));
  // Automatic by an ACTIVE line of its own, before any ! here gives a map a showWhen.
  const automatic = new Set([...placed.values()].filter(({ item }) => item.showWhen !== undefined).map(({ item }) => item.uuid));
  const followed = new Map<string, string>();

  for (const self of placed.values()) {
    for (const line of (built.mapsOf.get(self.item.uuid) ?? []).flatMap((map) => map.otherMapActs ?? [])) {
      const type = (line.fields[1] ?? "").trim();
      if (type !== "=" && type !== "!") {
        warn(line, "OTHER_MAP_ACT needs = or ! before the folder, so it activates nothing");
        continue;
      }
      const target = splitTarget(line, 2);
      if (!target) continue;
      const named = mapItemsNamed(built.layers, target.folder, target.map);
      const others = named.filter((item) => item.uuid !== self.item.uuid);
      if (others.length === 0) {
        const why = named.length > 0 ? "which is this map itself" : "which is no map or folder of the maps files";
        warn(line, `OTHER_MAP_ACT names "${target.text}", ${why}, so it activates nothing`);
        continue;
      }
      for (const other of others) {
        const why = type === "=" ? includeOther(self, other, automatic) : followOpposite(self, placed.get(other.uuid)!, automatic, followed, order);
        if (why) warn(line, why);
      }
    }
  }
}

// = : the other map is drawn whenever this one is. A warning when the other has an ACTIVE line.
function includeOther(self: Placed, other: LayerItem, automatic: Set<string>): string | null {
  const includes = self.item.includes ?? [];
  if (!includes.includes(other.uuid)) self.item.includes = [...includes, other.uuid];
  return automatic.has(other.uuid)
    ? `OTHER_MAP_ACT names map "${other.name}", which has an ACTIVE line as the guide does not allow; it is still drawn whenever "${self.item.name}" is`
    : null;
}

// ! : the other map is shown while this one is not, which the client reads only of an automatic
// map judged before it. Null when carried, else why it is not.
function followOpposite(self: Placed, other: Placed, automatic: Set<string>, followed: Map<string, string>, order: Map<string, number> | null): string | null {
  const notCarried = `OTHER_MAP_ACT:! on "${self.item.name}" is not carried to "${other.item.name}"`;
  if (!automatic.has(self.item.uuid)) return `${notCarried}: "${self.item.name}" has no ACTIVE line, and a map turned on by hand is no condition the other map can read`;
  if (automatic.has(other.item.uuid)) return `${notCarried}: "${other.item.name}" has an ACTIVE line, which the guide does not allow`;
  const earlier = followed.get(other.item.uuid);
  if (earlier) return `${notCarried}: it already shows while "${earlier}" is not`;
  const after = judgedAfter(self, other, order);
  if (after === null) return `${notCarried}: the two are in different layers and the package has no manifest.json, so which is judged first is not known`;
  if (!after) return `${notCarried}: "${other.item.name}" is judged before it, so the shown items it would read do not yet hold "${self.item.name}"`;
  const showWhen: Condition = ["NOT", [["has", "shownItems", self.item.uuid]]];
  other.item.showWhen = showWhen;
  followed.set(other.item.uuid, self.item.name);
  return null;
}

// Items are judged in file order, layers in manifest order. Null when the order of two layers is unknown.
function judgedAfter(self: Placed, other: Placed, order: Map<string, number> | null): boolean | null {
  if (self.layer === other.layer) return other.index > self.index;
  const [mine, theirs] = [order?.get(self.layer.slug), order?.get(other.layer.slug)];
  if (mine === undefined || theirs === undefined) return null;
  return theirs > mine;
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
