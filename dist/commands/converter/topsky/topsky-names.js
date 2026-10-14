"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.positionNamesFrom = positionNamesFrom;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
// The order a name is looked up in, first kind holding it wins.
const POINT_LAYERS = ["fix", "vor", "ndb", "airport"];
const RUNWAY_LAYER = "runway";
function positionNamesFrom(datasetsPath) {
    let points = null;
    let thresholds = null;
    return (name) => {
        const key = name.trim().toUpperCase();
        if (!key)
            return null;
        if (key.includes("/")) {
            thresholds ??= readThresholds(datasetsPath);
            return answer(thresholds.get(key));
        }
        points ??= POINT_LAYERS.map((layer) => readPoints(datasetsPath, layer));
        for (const layer of points) {
            const found = answer(layer.get(key));
            if (found)
                return found;
        }
        return null;
    };
}
function answer(places) {
    return places && places.length > 0 ? { at: places[0], places: places.length } : null;
}
function readFeatures(datasetsPath, layer) {
    const file = path_1.default.join(datasetsPath, `${layer}.geojson`);
    if (!fs_1.default.existsSync(file))
        return [];
    return JSON.parse(fs_1.default.readFileSync(file, "utf8")).features;
}
function add(index, key, at) {
    index.set(key, [...(index.get(key) ?? []), at]);
}
function readPoints(datasetsPath, layer) {
    const index = new Map();
    for (const feature of readFeatures(datasetsPath, layer)) {
        const name = feature.properties?.name;
        if (typeof name !== "string" || feature.geometry?.type !== "Point")
            continue;
        const [x, y] = feature.geometry.coordinates;
        add(index, name.trim().toUpperCase(), [x, y]);
    }
    return index;
}
// A runway feature runs from the threshold of its `name` to the threshold of its `oppositeId`.
function readThresholds(datasetsPath) {
    const index = new Map();
    for (const feature of readFeatures(datasetsPath, RUNWAY_LAYER)) {
        const { icao, name, oppositeId } = feature.properties ?? {};
        if (typeof icao !== "string" || feature.geometry?.type !== "LineString")
            continue;
        const [start, end] = feature.geometry.coordinates;
        if (typeof name === "string" && start)
            add(index, `${icao}/${name}`.toUpperCase(), [start[0], start[1]]);
        if (typeof oppositeId === "string" && end)
            add(index, `${icao}/${oppositeId}`.toUpperCase(), [end[0], end[1]]);
    }
    return index;
}
//# sourceMappingURL=topsky-names.js.map