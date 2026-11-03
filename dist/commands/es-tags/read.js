"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readEuroScopeFile = readEuroScopeFile;
const fs_1 = __importDefault(require("fs"));
// EuroScope writes its files in Windows-1252, where bytes 0x80 to 0x9F are characters (a euro sign, a bullet),
// not the control characters latin1 gives them.
const WINDOWS_1252 = new TextDecoder("windows-1252");
function readEuroScopeFile(file) {
    return WINDOWS_1252.decode(fs_1.default.readFileSync(file));
}
//# sourceMappingURL=read.js.map