"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAPS_FOLDER = void 0;
exports.tagsOfFeatures = tagsOfFeatures;
exports.layerSlug = layerSlug;
exports.itemsFromFeatures = itemsFromFeatures;
exports.buildLayerFile = buildLayerFile;
exports.writeLayerFile = writeLayerFile;
exports.readLayerHeader = readLayerHeader;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
/**
 * The map layer file: a GeoJSON FeatureCollection whose header (name, origin, items) comes before
 * its features, because the client reads it with a streaming reader and refuses a file the other
 * way round. Every uuid a feature carries has exactly one item row. The schema is
 * `@schemas/datasets/map-layer.schema.json`.
 */
// TopSky map layers are written under datasets/maps/; a manifest source keeps the folder.
exports.MAPS_FOLDER = "maps";
// Every tag the features carry, each once, in the order first met.
function tagsOfFeatures(features) {
    const tags = new Set();
    for (const feature of features) {
        const carried = feature.properties?.tags;
        if (!Array.isArray(carried))
            continue;
        for (const tag of carried) {
            if (typeof tag === "string")
                tags.add(tag);
        }
    }
    return [...tags];
}
// Lowercase, every run of anything but a letter or digit one "-", none at either end.
function layerSlug(text) {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
/**
 * One row per uuid, in the order the uuids first appear, named by the first feature carrying it.
 * A feature with no uuid, or whose name cannot be read, gets no row.
 */
function itemsFromFeatures(features, nameOf) {
    const items = [];
    const seen = new Set();
    for (const feature of features) {
        const uuid = feature.properties?.uuid;
        if (typeof uuid !== "string" || uuid.length === 0 || seen.has(uuid))
            continue;
        const name = nameOf(feature);
        if (name === null)
            continue;
        seen.add(uuid);
        items.push({ uuid, name });
    }
    return items;
}
// Key order is the file order: the header members, then features.
function buildLayerFile(header, features) {
    const tags = tagsOfFeatures(features);
    return {
        type: "FeatureCollection",
        name: header.name,
        origin: header.origin,
        ...(header.symbols ? { symbols: header.symbols } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        items: header.items,
        features,
    };
}
function writeLayerFile(filePath, header, features) {
    fs_1.default.mkdirSync(path_1.default.dirname(filePath), { recursive: true });
    fs_1.default.writeFileSync(filePath, JSON.stringify(buildLayerFile(header, features)), "utf8");
}
/**
 * The header of a layer file as the indexer needs it, refused as the client refuses it: an item
 * table after the features, or uuids with no table, which is a file written before the table existed.
 */
function readLayerHeader(filePath) {
    const text = fs_1.default.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(text);
    const features = Array.isArray(parsed.features) ? parsed.features : null;
    if (!features) {
        return { name: null, hasItems: false, items: [], refusal: "it has no features array" };
    }
    const name = typeof parsed.name === "string" ? parsed.name : null;
    const hasItems = Array.isArray(parsed.items);
    const items = hasItems ? parsed.items : [];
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
//# sourceMappingURL=layer-file.js.map