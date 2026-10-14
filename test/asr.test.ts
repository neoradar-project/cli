import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import AsrFolderConverter from "../src/commands/converter/asr";

// What an ASR file becomes as an STP profile's map items.

function convertAsr(lines: string[]): { uuid: string; showLabel: boolean; pointType?: string }[] {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-asr-"));
  try {
    const input = path.join(root, "ASRs");
    const output = path.join(root, "profiles");
    fs.mkdirSync(input, { recursive: true });
    fs.writeFileSync(path.join(input, "Heathrow.asr"), lines.join("\r\n") + "\r\n", "utf8");
    AsrFolderConverter.convertFolder(input, output);
    return JSON.parse(fs.readFileSync(path.join(output, "Heathrow.stp"), "utf8")).map.items;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("an ASR's Free Text lines reach the profile as the label items the label dataset holds", () => {
  const items = convertAsr([
    "Free Text:SCT2\\A1:freetext",
    "Free Text:SCT2\\ L :freetext",
    "Free Text:Airspace Bases\\5500:freetext",
    "Free Text:Airspace Bases\\FL75:freetext",
  ]);

  assert.deepEqual(items, [
    { showLabel: false, uuid: "label-a1", pointType: "text" },
    { showLabel: false, uuid: "label-l", pointType: "text" },
    { showLabel: false, uuid: "label-airspace-bases", pointType: "text" },
  ]);
});

test("the other ASR display lines keep the items they always had", () => {
  const items = convertAsr(["Fixes:DET:symbol", "Geo:EGLL Taxiways:", "ARTCC boundary:London FIR:"]);

  assert.deepEqual(items, [
    { showLabel: false, uuid: "fix-det", pointType: "icon+text" },
    { showLabel: false, uuid: "geo-egll-taxiways" },
    { showLabel: false, uuid: "artcc-london-fir" },
  ]);
});
