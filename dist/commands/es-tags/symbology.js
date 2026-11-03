"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.colorrefToRgb = void 0;
exports.parseSymbology = parseSymbology;
const fs_1 = __importDefault(require("fs"));
const sector_file_tools_1 = require("sector-file-tools");
const read_1 = require("./read");
// The same decoder the SCT colour defines go through (sector-file-tools' Color).
const colorrefToRgb = (value) => [...sector_file_tools_1.Color.withNameAndValue("", value).toRGB()];
exports.colorrefToRgb = colorrefToRgb;
function parseSymbology(file) {
    if (!fs_1.default.existsSync(file))
        throw new Error(`the symbology file ${file} does not exist`);
    const symbology = { file, datablock: new Map(), otherSections: new Map() };
    (0, read_1.readEuroScopeFile)(file)
        .split(/\r?\n/)
        .forEach((line, index) => {
        const fields = line.split(":");
        if (fields[0] !== "Datablock") {
            if (line.trim() !== "" && fields.length > 1)
                symbology.otherSections.set(fields[0], (symbology.otherSections.get(fields[0]) ?? 0) + 1);
            return;
        }
        if (fields.length !== 7)
            throw new Error(`${file} line ${index + 1}: a Datablock line has 7 fields, this one ${fields.length}: ${line}`);
        const [, name, colour, size, weight, style, align] = fields;
        const numbers = [colour, size, weight, style, align].map(Number);
        if (numbers.some((number) => !Number.isFinite(number)) || !/^\d+$/.test(colour)) {
            throw new Error(`${file} line ${index + 1}: a Datablock line's colour, size, weight, style and alignment are numbers: ${line}`);
        }
        symbology.datablock.set(name, {
            name,
            value: numbers[0],
            rgb: (0, exports.colorrefToRgb)(numbers[0]),
            size: numbers[1],
            lineWeight: numbers[2],
            lineStyle: numbers[3],
            textAlign: numbers[4],
            line: index + 1,
        });
    });
    return symbology;
}
//# sourceMappingURL=symbology.js.map