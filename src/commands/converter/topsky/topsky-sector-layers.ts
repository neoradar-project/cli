import fs from "fs";
import path from "path";

import { LayerItem } from "../../../helper/layer-file";
import { itemNameOf, SCT_LABEL_GROUP } from "./topsky-includes";

/**
 * The item rows of the sector-file layers the ESE step wrote, as a TopSky maps file reaches into
 * them: a special folder's map is included by the item of its name, and OVERRIDE_SCT_MAP leaves an
 * item unlisted. The maps stage owns `includes` and `listed` on these rows: each run clears what an
 * earlier run wrote, so a line taken out of the maps file takes its effect with it.
 */

// The Maps Window folders TopSky lists the sector file's items under, to the layer each is written to.
export const SECTOR_FOLDERS: Record<string, string> = {
  "ARTCC HIGH": "artccHigh",
  ARTCC: "artcc",
  "ARTCC LOW": "artccLow",
  "AIRWAYS H": "highAirway",
  "AIRWAYS L": "lowAirway",
  SID: "sid",
  STAR: "star",
  GEO: "geo",
  REGIONS: "region",
  "FREE TEXT": "label",
};

// The folders whose maps TopSky attaches to the sector-file item of the same name instead of listing them.
export const SPECIAL_FOLDERS = new Set(["ARTCC HIGH", "ARTCC", "ARTCC LOW", "GEO", "SID", "STAR", "FREE TEXT"]);

// A folder name as TopSky's folder lists compare it.
export const folderKey = (folder: string): string => folder.trim().toUpperCase();

interface LoadedLayer {
  filePath: string;
  body: { items?: LayerItem[]; features?: GeoJSON.Feature[] } & Record<string, unknown>;
  changed: boolean;
}

export class SectorLayers {
  private readonly loaded = new Map<string, LoadedLayer | null>();

  constructor(private readonly datasetsPath: string) {}

  /** Every item row of a layer; null when the ESE step wrote no such file. */
  items(layer: string): LayerItem[] | null {
    return this.load(layer)?.body.items ?? null;
  }

  /** The items named so in a layer, case aside; a free-text name may be Group or SCT2\Text. Null for no layer file. */
  find(layer: string, name: string): LayerItem[] | null {
    const loaded = this.load(layer);
    if (!loaded) return null;
    const items = loaded.body.items ?? [];
    if (layer === SECTOR_FOLDERS["FREE TEXT"] && name.trim().toUpperCase() === SCT_LABEL_GROUP) {
      return this.sectorFileLabels(loaded);
    }
    const wanted = itemNameOf(layer, name).toLowerCase();
    return items.filter((item) => item.name.toLowerCase() === wanted);
  }

  include(layer: string, uuid: string, included: string): void {
    this.patch(layer, uuid, (item) => {
      const includes = item.includes ?? [];
      if (!includes.includes(included)) item.includes = [...includes, included];
    });
  }

  unlist(layer: string, uuid: string): void {
    this.patch(layer, uuid, (item) => {
      item.listed = false;
    });
  }

  /** Writes every sector-file layer whose rows this run changed, earlier runs' patches cleared; the paths written. */
  write(): string[] {
    for (const layer of Object.values(SECTOR_FOLDERS)) this.load(layer);
    const written: string[] = [];
    for (const loaded of this.loaded.values()) {
      if (!loaded || !loaded.changed) continue;
      loaded.body.items = (loaded.body.items ?? []).map(ordered);
      fs.writeFileSync(loaded.filePath, JSON.stringify(loaded.body), "utf8");
      written.push(loaded.filePath);
    }
    return written;
  }

  private load(layer: string): LoadedLayer | null {
    if (this.loaded.has(layer)) return this.loaded.get(layer)!;
    const filePath = path.join(this.datasetsPath, `${layer}.geojson`);
    let loaded: LoadedLayer | null = null;
    if (fs.existsSync(filePath)) {
      const body = JSON.parse(fs.readFileSync(filePath, "utf8")) as LoadedLayer["body"];
      loaded = { filePath, body, changed: false };
      for (const item of body.items ?? []) {
        if (item.includes === undefined && item.listed === undefined) continue;
        delete item.includes;
        delete item.listed;
        loaded.changed = true;
      }
    }
    this.loaded.set(layer, loaded);
    return loaded;
  }

  private patch(layer: string, uuid: string, change: (item: LayerItem) => void): void {
    const loaded = this.load(layer);
    const item = loaded?.body.items?.find((candidate) => candidate.uuid === uuid);
    if (!loaded || !item) return;
    change(item);
    loaded.changed = true;
  }

  // The sector file's own [LABELS], which EuroScope lists as the SCT2 group: each text is an item.
  private sectorFileLabels(loaded: LoadedLayer): LayerItem[] {
    const own = new Set(
      (loaded.body.features ?? [])
        .filter((feature) => !feature.properties?.section)
        .map((feature) => feature.properties?.uuid)
        .filter((uuid): uuid is string => typeof uuid === "string")
    );
    return (loaded.body.items ?? []).filter((item) => own.has(item.uuid));
  }
}

// uuid and name first, then what the row already held, then the two the maps stage writes.
function ordered(item: LayerItem): LayerItem {
  const { uuid, name, includes, listed, ...rest } = item;
  return { uuid, name, ...rest, ...(includes ? { includes } : {}), ...(listed === false ? { listed } : {}) };
}
