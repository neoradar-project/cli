"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readPackageReferences = readPackageReferences;
exports.unknownProfileReferences = unknownProfileReferences;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const indexer_1 = require("../commands/indexer");
const layer_file_1 = require("./layer-file");
// Read as the client loads a package: the manifest's mapLayers files' item tables, and the folders under systems/.
function readPackageReferences(packageDir) {
    const datasetsDir = path_1.default.join(packageDir, "datasets");
    const manifest = JSON.parse(fs_1.default.readFileSync(path_1.default.join(packageDir, "manifest.json"), "utf-8"));
    const listed = new Set((manifest.mapLayers ?? []).map((layer) => layer.source).filter((source) => typeof source === "string"));
    const references = { itemLayer: new Map(), unlistedItemLayer: new Map(), systems: new Set(), unreadableLayers: [] };
    const readItems = (source, into) => {
        const file = path_1.default.join(datasetsDir, `${source}.geojson`);
        if (!fs_1.default.existsSync(file)) {
            if (listed.has(source))
                references.unreadableLayers.push(`datasets/${source}.geojson is in mapLayers but does not exist`);
            return;
        }
        let header;
        try {
            header = (0, layer_file_1.readLayerHeader)(file);
        }
        catch (error) {
            references.unreadableLayers.push(`datasets/${source}.geojson cannot be read: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        if (header.refusal) {
            references.unreadableLayers.push(`datasets/${source}.geojson is refused: ${header.refusal}`);
            return;
        }
        for (const item of header.items) {
            if (typeof item?.uuid === "string" && !into.has(item.uuid))
                into.set(item.uuid, source);
        }
    };
    for (const source of listed)
        readItems(source, references.itemLayer);
    if (fs_1.default.existsSync(datasetsDir)) {
        for (const source of (0, indexer_1.layerSources)(datasetsDir).filter((source) => !listed.has(source)))
            readItems(source, references.unlistedItemLayer);
    }
    const systemsDir = path_1.default.join(packageDir, "systems");
    if (fs_1.default.existsSync(systemsDir)) {
        for (const entry of fs_1.default.readdirSync(systemsDir, { withFileTypes: true })) {
            if (entry.isDirectory())
                references.systems.add(entry.name.toLowerCase());
        }
    }
    return references;
}
// Each map item, layer or system the profile names that the package does not have, one sentence each.
function unknownProfileReferences(profilePath, profileText, references) {
    let profile;
    try {
        profile = JSON.parse(profileText);
    }
    catch (error) {
        return [`${profilePath} cannot be read as JSON: ${error instanceof Error ? error.message : String(error)}`];
    }
    const problems = [];
    const items = Array.isArray(profile?.map?.items) ? profile.map.items : [];
    for (const item of items) {
        const uuid = item?.uuid;
        if (typeof uuid !== "string") {
            problems.push(`${profilePath} has a map item with no uuid`);
            continue;
        }
        if (references.itemLayer.has(uuid))
            continue;
        const unlisted = references.unlistedItemLayer.get(uuid);
        problems.push(unlisted !== undefined
            ? `${profilePath} names map item ${uuid}, whose layer datasets/${unlisted}.geojson is not in manifest.json mapLayers`
            : `${profilePath} names map item ${uuid}, which no map layer of the package holds`);
    }
    const system = profile?.atmSystem;
    if (typeof system === "string" && system.trim() !== "" && !references.systems.has(system.toLowerCase())) {
        problems.push(`${profilePath} names system ${system}, and the package has no systems/${system} folder`);
    }
    return problems;
}
//# sourceMappingURL=profile-references.js.map