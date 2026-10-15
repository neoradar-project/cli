"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCT_LABEL_GROUP = void 0;
exports.sectorItemsFrom = sectorItemsFrom;
exports.itemNameOf = itemNameOf;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const layer_file_1 = require("../../../helper/layer-file");
// TopSky's types, as the guide spells them, to the sector-file layer each is written to.
const LAYER_OF_TYPE = {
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
exports.SCT_LABEL_GROUP = "SCT2";
function sectorItemsFrom(datasetsPath) {
    const read = new Map();
    const itemsOf = (layer) => {
        if (!read.has(layer)) {
            const file = path_1.default.join(datasetsPath, `${layer}.geojson`);
            read.set(layer, fs_1.default.existsSync(file) ? (0, layer_file_1.readLayerHeader)(file).items : []);
        }
        return read.get(layer);
    };
    return (type, name) => {
        const layer = LAYER_OF_TYPE[type.trim().toUpperCase()];
        if (!layer)
            return null;
        const items = itemsOf(layer);
        if (name === null)
            return items.map((item) => item.uuid);
        const wanted = itemNameOf(layer, name).toLowerCase();
        return items.filter((item) => item.name.toLowerCase() === wanted).map((item) => item.uuid);
    };
}
// A free-text group is one item, but for the sector file's own labels, where each text is one.
function itemNameOf(layer, name) {
    if (layer !== "label")
        return name.trim();
    const split = name.indexOf("\\");
    if (split < 0)
        return name.trim();
    const group = name.slice(0, split).trim();
    return group.toUpperCase() === exports.SCT_LABEL_GROUP ? name.slice(split + 1).trim() : group;
}
//# sourceMappingURL=topsky-includes.js.map