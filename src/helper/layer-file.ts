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
  const shared = shareConditions(header.items, features);
  return {
    type: "FeatureCollection" as const,
    name: header.name,
    origin: header.origin,
    ...(header.symbols ? { symbols: header.symbols } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(Object.keys(shared.conditions).length > 0 ? { conditions: shared.conditions } : {}),
    items: shared.items,
    features: shared.features,
  };
}

export interface SharedConditions {
  // Each condition used two or more times, by its name.
  conditions: Record<string, unknown>;
  items: LayerItem[];
  features: GeoJSON.Feature[];
}

/**
 * Every showWhen, of an item or a drawing, whose canonical JSON occurs two or more times in the
 * file becomes one entry of the header's conditions, named when-<the uuid of the first item in the
 * table using it>, and each use becomes "$when-<uuid>". Further shared conditions first used by
 * the same item take when-<uuid>-2, -3 and on, in the order the file first meets them, item rows
 * before drawings. A condition used once stays where it is.
 */
export function shareConditions(items: LayerItem[], features: GeoJSON.Feature[]): SharedConditions {
  const uses = new Map<string, { value: unknown; count: number }>();
  // The conditions each item uses, its row's first, then its drawings' in file order.
  const usedBy = new Map<string, string[]>();
  // Insertion order is the order the file first meets each condition: item rows, then drawings.
  const count = (uuid: unknown, value: unknown) => {
    if (value === undefined || typeof value === "string") return;
    const key = canonicalJson(value);
    uses.set(key, { value, count: (uses.get(key)?.count ?? 0) + 1 });
    if (typeof uuid !== "string") return;
    const keys = usedBy.get(uuid) ?? [];
    if (!keys.includes(key)) usedBy.set(uuid, [...keys, key]);
  };
  for (const item of items) count(item.uuid, item.showWhen);
  for (const feature of features) count(feature.properties?.uuid, feature.properties?.showWhen);

  // Each shared condition under the first item in the table using it, in the order first met.
  const byItem = new Map<string, string[]>();
  for (const [key, use] of uses) {
    if (use.count < 2) continue;
    const first = items.find((item) => usedBy.get(item.uuid)?.includes(key));
    if (first) byItem.set(first.uuid, [...(byItem.get(first.uuid) ?? []), key]);
  }

  // Every item's first takes when-<uuid> before any suffix is given, so a suffix never takes an item's own name.
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const [uuid, keys] of byItem) {
    names.set(keys[0], `when-${uuid}`);
    taken.add(`when-${uuid}`);
  }
  for (const [uuid, keys] of byItem) {
    let suffix = 2;
    for (const key of keys.slice(1)) {
      while (taken.has(`when-${uuid}-${suffix}`)) suffix++;
      names.set(key, `when-${uuid}-${suffix}`);
      taken.add(`when-${uuid}-${suffix}`);
    }
  }

  // The table in item order, each item's conditions in the order first met.
  const conditions: Record<string, unknown> = {};
  for (const item of items) {
    for (const key of byItem.get(item.uuid) ?? []) conditions[names.get(key)!] = uses.get(key)!.value;
  }

  const named = (value: unknown): unknown => {
    if (value === undefined || typeof value === "string") return value;
    const name = names.get(canonicalJson(value));
    return name ? `$${name}` : value;
  };
  return {
    conditions,
    items: items.map((item) => (item.showWhen === undefined ? item : { ...item, showWhen: named(item.showWhen) })),
    features: features.map((feature) =>
      feature.properties?.showWhen === undefined ? feature : { ...feature, properties: { ...feature.properties, showWhen: named(feature.properties.showWhen) } }
    ),
  };
}

// JSON with every object's keys sorted, so two conditions written alike compare equal.
function canonicalJson(value: unknown): string {
  const sorted = (inner: unknown): unknown => {
    if (Array.isArray(inner)) return inner.map(sorted);
    if (inner && typeof inner === "object") {
      return Object.fromEntries(
        Object.entries(inner as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, nested]) => [key, sorted(nested)])
      );
    }
    return inner;
  };
  return JSON.stringify(sorted(value));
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
