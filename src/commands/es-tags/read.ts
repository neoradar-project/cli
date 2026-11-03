import fs from "fs";

// EuroScope writes its files in Windows-1252, where bytes 0x80 to 0x9F are characters (a euro sign, a bullet),
// not the control characters latin1 gives them.
const WINDOWS_1252 = new TextDecoder("windows-1252");

export function readEuroScopeFile(file: string): string {
  return WINDOWS_1252.decode(fs.readFileSync(file));
}
