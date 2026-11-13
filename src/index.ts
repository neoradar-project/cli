#!/usr/bin/env node
import figlet from "figlet";
import { isHalloweenWeek } from "./helper/fun";
import { buildProgram } from "./program";

console.log(
  figlet.textSync("NeoRadar CLI", {
    font: isHalloweenWeek() ? "Ghost" : "Standard",
  })
);

const program = buildProgram();
program.parse(process.argv);

if (!process.argv.slice(2).length) {
  program.outputHelp();
}
