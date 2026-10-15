"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SectorLayers = exports.folderKey = exports.SPECIAL_FOLDERS = exports.SECTOR_FOLDERS = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const topsky_includes_1 = require("./topsky-includes");
/**
 * The item rows of the sector-file layers the ESE step wrote, as a TopSky maps file reaches into
 * them: a special folder's map is included by the item of its name, and OVERRIDE_SCT_MAP leaves an
 * item unlisted. The maps stage owns `includes` and `listed` on these rows: each run clears what an
 * earlier run wrote, so a line taken out of the maps file takes its effect with it.
 */
// The Maps Window folders TopSky lists the sector file's items under, to the layer each is written to.
exports.SECTOR_FOLDERS = {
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
exports.SPECIAL_FOLDERS = new Set(["ARTCC HIGH", "ARTCC", "ARTCC LOW", "GEO", "SID", "STAR", "FREE TEXT"]);
// A folder name as TopSky's folder lists compare it.
const folderKey = (folder) => folder.trim().toUpperCase();
exports.folderKey = folderKey;
class SectorLayers {
    datasetsPath;
    loaded = new Map();
    constructor(datasetsPath) {
        this.datasetsPath = datasetsPath;
    }
    /** Every item row of a layer; null when the ESE step wrote no such file. */
    items(layer) {
        return this.load(layer)?.body.items ?? null;
    }
    /** The items named so in a layer, case aside; a free-text name may be Group or SCT2\Text. Null for no layer file. */
    find(layer, name) {
        const loaded = this.load(layer);
        if (!loaded)
            return null;
        const items = loaded.body.items ?? [];
        if (layer === exports.SECTOR_FOLDERS["FREE TEXT"] && name.trim().toUpperCase() === topsky_includes_1.SCT_LABEL_GROUP) {
            return this.sectorFileLabels(loaded);
        }
        const wanted = (0, topsky_includes_1.itemNameOf)(layer, name).toLowerCase();
        return items.filter((item) => item.name.toLowerCase() === wanted);
    }
    include(layer, uuid, included) {
        this.patch(layer, uuid, (item) => {
            const includes = item.includes ?? [];
            if (!includes.includes(included))
                item.includes = [...includes, included];
        });
    }
    unlist(layer, uuid) {
        this.patch(layer, uuid, (item) => {
            item.listed = false;
        });
    }
    /** Writes every sector-file layer whose rows this run changed, earlier runs' patches cleared; the paths written. */
    write() {
        for (const layer of Object.values(exports.SECTOR_FOLDERS))
            this.load(layer);
        const written = [];
        for (const loaded of this.loaded.values()) {
            if (!loaded || !loaded.changed)
                continue;
            loaded.body.items = (loaded.body.items ?? []).map(ordered);
            fs_1.default.writeFileSync(loaded.filePath, JSON.stringify(loaded.body), "utf8");
            written.push(loaded.filePath);
        }
        return written;
    }
    load(layer) {
        if (this.loaded.has(layer))
            return this.loaded.get(layer);
        const filePath = path_1.default.join(this.datasetsPath, `${layer}.geojson`);
        let loaded = null;
        if (fs_1.default.existsSync(filePath)) {
            const body = JSON.parse(fs_1.default.readFileSync(filePath, "utf8"));
            loaded = { filePath, body, changed: false };
            for (const item of body.items ?? []) {
                if (item.includes === undefined && item.listed === undefined)
                    continue;
                delete item.includes;
                delete item.listed;
                loaded.changed = true;
            }
        }
        this.loaded.set(layer, loaded);
        return loaded;
    }
    patch(layer, uuid, change) {
        const loaded = this.load(layer);
        const item = loaded?.body.items?.find((candidate) => candidate.uuid === uuid);
        if (!loaded || !item)
            return;
        change(item);
        loaded.changed = true;
    }
    // The sector file's own [LABELS], which EuroScope lists as the SCT2 group: each text is an item.
    sectorFileLabels(loaded) {
        const own = new Set((loaded.body.features ?? [])
            .filter((feature) => !feature.properties?.section)
            .map((feature) => feature.properties?.uuid)
            .filter((uuid) => typeof uuid === "string"));
        return (loaded.body.items ?? []).filter((item) => own.has(item.uuid));
    }
}
exports.SectorLayers = SectorLayers;
// uuid and name first, then what the row already held, then the two the maps stage writes.
function ordered(item) {
    const { uuid, name, includes, listed, ...rest } = item;
    return { uuid, name, ...rest, ...(includes ? { includes } : {}), ...(listed === false ? { listed } : {}) };
}
//# sourceMappingURL=topsky-sector-layers.js.map