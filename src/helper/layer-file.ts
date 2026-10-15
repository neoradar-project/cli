import fs from "fs";
import path from "path";

/**
 * The map layer file: a GeoJSON FeatureCollection whose header (name, origin, items) comes before
 * its features, because the client reads it with a streaming reader and refuses a file the other
 * way round. Every uuid a feature carries has exactly one item row. The schema is
 * `@schemas/datasets/map-layer.schema.json`.
 */

// TopSky map layers are written under datasets/maps/; a manifest source keeps the folder.
export const MAPS_FOLDER = "maps";

export type LayerOriginKind = "sector-file" | "topsky-maps" | "authored";

export interface LayerOrigin {
  kind: LayerOriginKind;
  file?: string;
  version?: string;
}

export interface LayerItem {
  uuid: string;
  name: string;
  // Draw order among map items, lower first; absent is 1.
  order?: number;
  // The condition over the session that shows the item by itself; absent leaves it manual.
  showWhen?: unknown;
  // Uuids of other items, in any layer, drawn whenever this one is.
  includes?: string[];
  // false leaves the item out of Map Edit's list; absent is listed.
  listed?: boolean;
}

export interface LayerHeader {
  name: string;
  origin: LayerOrigin;
  // The symbols this file's points name, in the systems/shapes.json shape vocabulary.
  symbols?: Record<string, unknown>;
  items: LayerItem[];
}

// Every tag the features carry, each once, in the order first met.
export function tagsOfFeatures(features: GeoJSON.Feature[]): string[] {
  const tags = new Set<string>();
  for (const feature of features) {
    const carried = feature.properties?.tags;
    if (!Array.isArray(carried)) continue;
    for (const tag of carried) {
      if (typeof tag === "string") tags.add(tag);
    }
  }
  return [...tags];
}

// Lowercase, every run of anything but a letter or digit one "-", none at either end.
export function layerSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * One row per uuid, in the order the uuids first appear, named by the first feature carrying it.
 * A feature with no uuid, or whose name cannot be read, gets no row.
 */
export function itemsFromFeatures(
  features: GeoJSON.Feature[],
  nameOf: (feature: GeoJSON.Feature) => string | null
): LayerItem[] {
  const items: LayerItem[] = [];
  const seen = new Set<string>();
  for (const feature of features) {
    const uuid = feature.properties?.uuid;
    if (typeof uuid !== "string" || uuid.length === 0 || seen.has(uuid)) continue;
    const name = nameOf(feature);
    if (name === null) continue;
    seen.add(uuid);
    items.push({ uuid, name });
  }
  return items;
}

// Key order is the file order: the header members, then features.
export function buildLayerFile(header: LayerHeader, features: GeoJSON.Feature[]) {
  const tags = tagsOfFeatures(features);
  return {
    type: "FeatureCollection" as const,
    name: header.name,
    origin: header.origin,
    ...(header.symbols ? { symbols: header.symbols } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    items: header.items,
    features,
  };
}

export function writeLayerFile(filePath: string, header: LayerHeader, features: GeoJSON.Feature[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(buildLayerFile(header, features)), "utf8");
}

export interface ReadLayerHeader {
  name: string | null;
  hasItems: boolean;
  items: LayerItem[];
  // Set when the file cannot be used as a layer, with the reason.
  refusal: string | null;
}

/**
 * The header of a layer file as the indexer needs it, refused as the client refuses it: an item
 * table after the features, or uuids with no table, which is a file written before the table existed.
 */
export function readLayerHeader(filePath: string): ReadLayerHeader {
  const text = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const features = Array.isArray(parsed.features) ? (parsed.features as GeoJSON.Feature[]) : null;
  if (!features) {
    return { name: null, hasItems: false, items: [], refusal: "it has no features array" };
  }

  const name = typeof parsed.name === "string" ? parsed.name : null;
  const hasItems = Array.isArray(parsed.items);
  const items = hasItems ? (parsed.items as LayerItem[]) : [];
  const keys = Object.keys(parsed);
  if (hasItems && keys.indexOf("items") > keys.indexOf("features")) {
    return { name, hasItems, items, refusal: "its items table comes after its features" };
  }
  const carriesUuids = features.some((feature) => typeof feature.properties?.uuid === "string");
  if (carriesUuids && !hasItems) {
    return { name, hasItems, items, refusal: "its features carry uuids and it has no items table" };
  }
  return { name, hasItems, items, refusal: null };
}
