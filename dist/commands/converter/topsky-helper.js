"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkIfColourIsValid = exports.pushFeatureIfValid = exports.getUUID = exports.parseColorDef = exports.pushMapIfValid = exports.EMPTY_MAP = exports.createEmptyMap = void 0;
const layer_file_1 = require("../../helper/layer-file");
const logger_1 = require("../../helper/logger");
const createEmptyMap = () => ({
    name: "",
    folder: "",
    featureCollection: {
        type: "FeatureCollection",
        features: [],
    },
});
exports.createEmptyMap = createEmptyMap;
exports.EMPTY_MAP = (0, exports.createEmptyMap)();
const pushMapIfValid = (map, maps) => {
    if (map.featureCollection.features.length > 0) {
        maps.push(map);
        return true;
    }
    return false;
};
exports.pushMapIfValid = pushMapIfValid;
const parseColorDef = (line) => {
    const parts = line.split(":");
    if (parts.length < 3) {
        (0, logger_1.logSCTParsingWarning)(`Invalid COLORDEF line: "${line}". Expected format: "COLORDEF:<colorName>:<r>:<g>:<b>"`);
        return undefined;
    }
    const colorName = parts[1];
    const colorValues = parts.slice(2).map(Number);
    return [colorName, colorValues];
};
exports.parseColorDef = parseColorDef;
// The map's item uuid: its name and folder, slugged as a layer file name is.
const getUUID = (map) => (0, layer_file_1.layerSlug)(`${map.name}-${map.folder}`);
exports.getUUID = getUUID;
const pushFeatureIfValid = (currentLineString, currentMultiLineString, 
// null writes no lineStyle, so the layer's own style colours the feature.
color, map) => {
    if (currentLineString && currentLineString.coordinates.length > 0) {
        const feature = {
            type: "Feature",
            geometry: currentLineString,
            properties: {
                name: map.name,
                type: map.folder,
                uuid: (0, exports.getUUID)(map),
                ...(color ? { lineStyle: { color: color } } : {}),
            },
        };
        map.featureCollection.features.push(feature);
    }
    if (currentMultiLineString && currentMultiLineString.coordinates.length > 0) {
        const feature = {
            type: "Feature",
            geometry: currentMultiLineString,
            properties: {
                name: map.name,
                type: map.folder,
                uuid: (0, exports.getUUID)(map),
                ...(color ? { lineStyle: { color: color } } : {}),
            },
        };
        map.featureCollection.features.push(feature);
    }
    return { lineString: null, multiLineString: null };
};
exports.pushFeatureIfValid = pushFeatureIfValid;
const checkIfColourIsValid = (color, colourMap, spinner) => {
    if (color && !colourMap[color]) {
        (0, logger_1.logSCTParsingWarning)(`Color "${color}" not defined in COLORDEF.`);
        spinner.warn(`Unknown color "${color}" in map.`);
        return false;
    }
    return true;
};
exports.checkIfColourIsValid = checkIfColourIsValid;
//# sourceMappingURL=topsky-helper.js.map