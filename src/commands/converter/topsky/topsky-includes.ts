import fs from "fs";
import path from "path";

import { readLayerHeader } from "../../../helper/layer-file";

/**
 * SCTFILEDATA's "Type", "Type\Name", "FREETEXT\Group" and "FREETEXT\Group\Name" as the uuids of the
 * sector-file items the ESE step has already written, looked up by name in their layer's item
 * table. Null for a type the sector-file datasets do not hold; an empty list for a name none holds.
 */
export type SectorItems = (type: string, name: string | null) => string[] | null;

// TopSky's types, as the guide spells them, to the sector-file layer each is written to.
const LAYER_OF_TYPE: Record<string, string> = {
  "LOW AIRWAY": "lowAirway",
  "HIGH AIRWAY": "highAirway",
  "ARTCC LOW": "artccLow",
  ARTCC: "artcc",
  "ARTCC HIGH": "artccHigh",
  SID: "sid",
  STAR: "star",
  GEO: "geo",
  REGIONS: "region",
  FREETEXT: "label",
};

// The free-text group EuroScope lists the sector file's [LABELS] under: each of its texts is an item.
export const SCT_LABEL_GROUP = "SCT2";

export function sectorItemsFrom(datasetsPath: string): SectorItems {
  const read = new Map<string, { uuid: string; name: string }[]>();
  const itemsOf = (layer: string) => {
    if (!read.has(layer)) {
      const file = path.join(datasetsPath, `${layer}.geojson`);
      read.set(layer, fs.existsSync(file) ? readLayerHeader(file).items : []);
    }
    return read.get(layer)!;
  };

  return (type: string, name: string | null): string[] | null => {
    const layer = LAYER_OF_TYPE[type.trim().toUpperCase()];
    if (!layer) return null;
    const items = itemsOf(layer);
    if (name === null) return items.map((item) => item.uuid);
    const wanted = itemNameOf(layer, name).toLowerCase();
    return items.filter((item) => item.name.toLowerCase() === wanted).map((item) => item.uuid);
  };
}

// A free-text group is one item, but for the sector file's own labels, where each text is one.
export function itemNameOf(layer: string, name: string): string {
  if (layer !== "label") return name.trim();
  const split = name.indexOf("\\");
  if (split < 0) return name.trim();
  const group = name.slice(0, split).trim();
  return group.toUpperCase() === SCT_LABEL_GROUP ? name.slice(split + 1).trim() : group;
}
