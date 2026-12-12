"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.indexer = void 0;
exports.indexDatasets = indexDatasets;
exports.layerSources = layerSources;
const ora_1 = __importDefault(require("ora"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const utils_1 = require("../utils");
const nse_1 = require("../helper/nse");
const layer_file_1 = require("../helper/layer-file");
const DEFAULT_LABEL_LAYERS = ["label"];
const DEFAULT_LAYERS_WITH_LABELS = ["fix", "vor", "ndb", "airport", "runway"];
const PREFERRED_LAYER_ORDER = [
    "region",
    "artcc",
    "artccHigh",
    "artccLow",
    "lowAirway",
    "highAirway",
    "sid",
    "star",
    "geo",
    "fix",
    "vor",
    "ndb",
    "airport",
    "runway",
    "label",
];
/**
 * Adds a manifest mapLayers row for every layer file under datasets/ and datasets/maps/ that has
 * none, named by the file's header. It never removes or edits a row. The item tables live in the
 * layer files themselves, so nothing is written to nse.json but the removal of retired sections.
 */
const indexer = async (packagePath, skipConfirmation = false) => {
    if (!skipConfirmation) {
        const confirm = await (0, utils_1.askForConfirmation)("\n⚠️  CAUTION: This operation will add a manifest layer for every layer file that has none. It will NOT remove or modify existing layers in your manifest");
        if (!confirm) {
            console.log("Conversion aborted by user.");
            return;
        }
    }
    let datasetPath = `${packagePath}/package/datasets`;
    if (!fs_1.default.existsSync(`${packagePath}/package`) && fs_1.default.existsSync(`${packagePath}/datasets`)) {
        datasetPath = `${packagePath}/datasets`;
    }
    else if (!fs_1.default.existsSync(datasetPath)) {
        console.error(`Dataset path does not exist: ${datasetPath}. Please provide a valid package path.`);
        return;
    }
    const spinner = (0, ora_1.default)(`Indexing layer files in: ${datasetPath}`).start();
    const result = indexDatasets(datasetPath);
    for (const refused of result.refused) {
        spinner.warn(`datasets/${refused.source}.geojson is not listed: ${refused.reason}. Rebuild it with this neoradar-cli, or delete it.`);
    }
    for (const layer of result.layers) {
        spinner.info(`Layer ${layer.source}: "${layer.name}", ${layer.items} items`);
    }
    if (result.added.length > 0) {
        spinner.info(`Manifest updated with ${result.added.length} new layers: ${result.added.join(", ")}.`);
    }
    else {
        spinner.info("No new layers to add to the manifest.");
    }
    spinner.succeed("Indexing completed successfully.");
};
exports.indexer = indexer;
// The work of the index command, without the prompt and the spinner.
function indexDatasets(datasetPath) {
    const result = { layers: [], refused: [], added: [] };
    (0, nse_1.scrubRetiredNseSections)(datasetPath);
    for (const source of layerSources(datasetPath)) {
        const header = (0, layer_file_1.readLayerHeader)(path_1.default.join(datasetPath, `${source}.geojson`));
        if (header.refusal) {
            result.refused.push({ source, reason: header.refusal });
            continue;
        }
        result.layers.push({ source, name: header.name ?? source, items: header.items.length });
    }
    const manifestPath = path_1.default.join(datasetPath, "..", "manifest.json");
    if (!fs_1.default.existsSync(manifestPath))
        return result;
    const manifestData = JSON.parse(fs_1.default.readFileSync(manifestPath, "utf-8"));
    const mapLayers = manifestData.mapLayers || [];
    const existing = new Set(mapLayers.map((layer) => layer.source));
    for (const layer of sortLayersByPreferredOrder(result.layers)) {
        if (existing.has(layer.source))
            continue;
        mapLayers.push({
            source: layer.source,
            type: "geojson",
            name: layer.name,
            hasLabels: DEFAULT_LAYERS_WITH_LABELS.includes(layer.source.toLowerCase()),
            isLabelLayer: DEFAULT_LABEL_LAYERS.includes(layer.source.toLowerCase()),
        });
        result.added.push(layer.source);
    }
    if (result.added.length > 0) {
        manifestData.mapLayers = mapLayers;
        fs_1.default.writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2));
    }
    return result;
}
// datasets/*.geojson, then datasets/maps/*.geojson, each in name order.
function layerSources(datasetPath) {
    const inFolder = (folder, prefix) => fs_1.default.existsSync(folder)
        ? fs_1.default
            .readdirSync(folder)
            .filter((file) => file.endsWith(".geojson") && fs_1.default.statSync(path_1.default.join(folder, file)).isFile())
            .sort()
            .map((file) => prefix + file.replace(/\.geojson$/, ""))
        : [];
    return [...inFolder(datasetPath, ""), ...inFolder(path_1.default.join(datasetPath, layer_file_1.MAPS_FOLDER), `${layer_file_1.MAPS_FOLDER}/`)];
}
const sortLayersByPreferredOrder = (layers) => {
    return [...layers].sort((a, b) => {
        const indexA = PREFERRED_LAYER_ORDER.indexOf(a.source);
        const indexB = PREFERRED_LAYER_ORDER.indexOf(b.source);
        if (indexA !== -1 && indexB !== -1) {
            return indexA - indexB;
        }
        if (indexA !== -1 && indexB === -1) {
            return -1;
        }
        if (indexA === -1 && indexB !== -1) {
            return 1;
        }
        return 0;
    });
};
//# sourceMappingURL=indexer.js.map