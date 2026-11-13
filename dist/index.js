#!/usr/bin/env node
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const figlet_1 = __importDefault(require("figlet"));
const fun_1 = require("./helper/fun");
const program_1 = require("./program");
console.log(figlet_1.default.textSync("NeoRadar CLI", {
    font: (0, fun_1.isHalloweenWeek)() ? "Ghost" : "Standard",
}));
const program = (0, program_1.buildProgram)();
program.parse(process.argv);
if (!process.argv.slice(2).length) {
    program.outputHelp();
}
//# sourceMappingURL=index.js.map