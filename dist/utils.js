"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.askForConfirmation = exports.cleanEndLines = exports.convertColorFeaturePropertyToGeojsonProperties = exports.fileFilesWithExtension = exports.getCurrentAiracCycle = void 0;
exports.getFeatureName = getFeatureName;
exports.sectorItemName = sectorItemName;
exports.generateGeoJsonFilesForType = generateGeoJsonFilesForType;
const fs_1 = __importDefault(require("fs"));
const readline_1 = __importDefault(require("readline"));
const layer_file_1 = require("./helper/layer-file");
const getCurrentAiracCycle = () => {
    const today = new Date();
    const year = today.getUTCFullYear();
    const month = today.getUTCMonth() + 1; // Months are 0-indexed in JavaScript
    const cycleMonth = Math.ceil(month / 2) * 2; // AIRAC cycles are every 28 days, so we round up to the nearest even month
    const cycleYear = cycleMonth > 12 ? year + 1 : year; // If the month exceeds December, increment the year
    const cycleMonthStr = cycleMonth > 9 ? cycleMonth.toString() : `0${cycleMonth}`;
    return `${cycleYear.toFixed(0).slice(2)}${cycleMonthStr}`;
};
exports.getCurrentAiracCycle = getCurrentAiracCycle;
const fileFilesWithExtension = (directory, extensions) => {
    const matchingFiles = [];
    try {
        const files = fs_1.default.readdirSync(directory);
        files.forEach((file) => {
            if (extensions.some((ext) => file.endsWith(ext))) {
                matchingFiles.push(file);
            }
        });
    }
    catch (error) {
        console.error(`Error reading directory ${directory}: ${error instanceof Error ? error.message : "Unknown error"}`);
        return [];
    }
    return matchingFiles;
};
exports.fileFilesWithExtension = fileFilesWithExtension;
function getFeatureName(feature) {
    if (!feature || !feature.properties || !feature.properties.type) {
        console.warn("Feature without properties or type:", feature);
        return null;
    }
    const type = feature.properties.type;
    // Standard name property types
    if (["airport", "fix", "highAirway", "lowAirway", "ndb", "vor"].includes(type)) {
        if (feature.properties.name) {
            return feature.properties.name;
        }
    }
    if (["region"].includes(type)) {
        if (feature.properties.region) {
            return feature.properties.region;
        }
    }
    // Section property types
    if (["artccHigh", "artccLow", "artcc", "geo", "highAirway", "lowAirway", "sid", "star"].includes(type)) {
        if (feature.properties.section) {
            return feature.properties.section;
        }
    }
    // Label specific
    if (type === "label") {
        if (feature.properties.section) {
            return feature.properties.section;
        }
        if (feature.properties.value) {
            return feature.properties.value;
        }
    }
    // Runway specific (combine ICAO and name)
    if (type === "runway") {
        if (feature.properties.icao && feature.properties.name) {
            return `${feature.properties.icao}-${feature.properties.name}-${feature.properties.oppositeId}`;
        }
    }
    // Default fallback
    if (feature.properties.name) {
        return feature.properties.name;
    }
    return null;
}
// The drawn text of a sector-file label: its value without the [LABELS] line's enclosing quotes.
const labelText = (value) => value.replace(/^"+|"+$/g, "");
// An item row's name: a [LABELS] label, which has no section, is named by its text, trimmed.
function sectorItemName(feature) {
    const name = getFeatureName(feature);
    const properties = feature.properties;
    if (name === null || properties?.type !== "label" || properties.section)
        return name;
    return labelText(name).trim();
}
// A sector-file layer: one item row per uuid, then each label's "value" moves to "text".
async function generateGeoJsonFilesForType(path, fileOrTypeName, allFeatures, sourceFile) {
    const formattedType = fileOrTypeName.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const items = (0, layer_file_1.itemsFromFeatures)(allFeatures, sectorItemName);
    for (const feature of allFeatures) {
        const properties = feature.properties;
        if (!properties || typeof properties.value !== "string")
            continue;
        properties.text = labelText(properties.value);
        delete properties.value;
    }
    (0, layer_file_1.writeLayerFile)(`${path}/${formattedType}.geojson`, {
        name: formattedType,
        origin: { kind: "sector-file", file: sourceFile },
        items,
    }, allFeatures);
}
const convertColorFeaturePropertyToGeojsonProperties = (feature, isPolygon = false) => {
    const { properties } = feature;
    if (!properties) {
        return feature;
    }
    const { color, ...rest } = properties;
    if (!color) {
        return feature;
    }
    const style = {
        color,
    };
    if (isPolygon) {
        return {
            ...feature,
            properties: {
                ...rest,
                fillStyle: {
                    color,
                },
            },
        };
    }
    else {
        return {
            ...feature,
            properties: {
                ...rest,
                lineStyle: {
                    color,
                },
            },
        };
    }
};
exports.convertColorFeaturePropertyToGeojsonProperties = convertColorFeaturePropertyToGeojsonProperties;
const cleanEndLines = (value) => value.replace(/\r/g, "");
exports.cleanEndLines = cleanEndLines;
const askForConfirmation = (message) => {
    console.warn(message);
    const rl = readline_1.default.createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    return new Promise((resolve) => {
        rl.question("Do you want to continue? Y(es)/n(o): ", (answer) => {
            rl.close();
            resolve(answer.toLowerCase() === "y" || answer.toLowerCase() === "yes");
        });
    });
};
exports.askForConfirmation = askForConfirmation;
//# sourceMappingURL=utils.js.map