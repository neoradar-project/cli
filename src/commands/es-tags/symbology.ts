import fs from "fs";
import { Color } from "sector-file-tools";
import { readEuroScopeFile } from "./read";

// A EuroScope symbology file. Its lines are written by 0x50bae6 as "%s:%s:%d:%.1f:%d:%d:%d": section, name, colour
// (a Windows COLORREF, 0x00BBGGRR), size, then line weight, line style and text alignment in the dialog's order
// (the manual's Symbology Settings page). The tag drawer takes an item's font from its colour entry's size.

export interface DatablockColour {
  name: string;
  value: number;
  rgb: [number, number, number];
  size: number;
  lineWeight: number;
  lineStyle: number;
  textAlign: number;
  line: number;
}

export interface Symbology {
  file: string;
  datablock: Map<string, DatablockColour>;
  // Every other section's line count, which the converter reads nothing from.
  otherSections: Map<string, number>;
}

// The same decoder the SCT colour defines go through (sector-file-tools' Color).
export const colorrefToRgb = (value: number): [number, number, number] => [...Color.withNameAndValue("", value).toRGB()] as [number, number, number];

export function parseSymbology(file: string): Symbology {
  if (!fs.existsSync(file)) throw new Error(`the symbology file ${file} does not exist`);
  const symbology: Symbology = { file, datablock: new Map(), otherSections: new Map() };
  readEuroScopeFile(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      const fields = line.split(":");
      if (fields[0] !== "Datablock") {
        if (line.trim() !== "" && fields.length > 1) symbology.otherSections.set(fields[0], (symbology.otherSections.get(fields[0]) ?? 0) + 1);
        return;
      }
      if (fields.length !== 7) throw new Error(`${file} line ${index + 1}: a Datablock line has 7 fields, this one ${fields.length}: ${line}`);
      const [, name, colour, size, weight, style, align] = fields;
      const numbers = [colour, size, weight, style, align].map(Number);
      if (numbers.some((number) => !Number.isFinite(number)) || !/^\d+$/.test(colour)) {
        throw new Error(`${file} line ${index + 1}: a Datablock line's colour, size, weight, style and alignment are numbers: ${line}`);
      }
      symbology.datablock.set(name, {
        name,
        value: numbers[0],
        rgb: colorrefToRgb(numbers[0]),
        size: numbers[1],
        lineWeight: numbers[2],
        lineStyle: numbers[3],
        textAlign: numbers[4],
        line: index + 1,
      });
    });
  return symbology;
}
