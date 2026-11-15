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

function convertAsrMap(lines: string[]): Record<string, unknown> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-asr-"));
  try {
    const input = path.join(root, "ASRs");
    const output = path.join(root, "profiles");
    fs.mkdirSync(input, { recursive: true });
    fs.writeFileSync(path.join(input, "Heathrow.asr"), lines.join("\r\n") + "\r\n", "utf8");
    AsrFolderConverter.convertFolder(input, output);
    return JSON.parse(fs.readFileSync(path.join(output, "Heathrow.stp"), "utf8")).map;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("HideMapData and ShowMapData are the profile's hideTags and showTags, lowercased as the maps stage writes them", () => {
  const map = convertAsrMap([
    "PLUGIN:TopSky plugin:HideMapData:AirspaceBases,FixLabels",
    "PLUGIN:TopSky plugin:ShowMapData:NERC,Fixes,Centrelines,Ticks",
  ]);

  assert.deepEqual(map.hideTags, ["airspacebases", "fixlabels"]);
  assert.deepEqual(map.showTags, ["nerc", "fixes", "centrelines", "ticks"]);
});

test("several HideMapData lines name each tag once", () => {
  const map = convertAsrMap([
    "PLUGIN:TopSky plugin:HideMapData:NERC,AirspaceBases,Fixes,FixLabels",
    "PLUGIN:TopSky plugin:HideMapData:FixLabels,Ticks",
  ]);

  assert.deepEqual(map.hideTags, ["nerc", "airspacebases", "fixes", "fixlabels", "ticks"]);
});

test("ShowMaps and HideMaps force each map on or off, by the uuid the maps stage gives it", () => {
  const map = convertAsrMap([
    "PLUGIN:TopSky plugin:ShowMaps:Release/Delegation Lines\\Gatwick Release:RMAs\\Birmingham 15",
    "PLUGIN:TopSky plugin:HideMaps:RMAs\\Heathrow RMA Easterlies:RMAs\\Birmingham 15",
  ]);

  assert.deepEqual(map.items, [
    { showLabel: false, uuid: "gatwick-release-release-delegation-lines" },
    { showLabel: false, uuid: "heathrow-rma-easterlies-rmas", show: "off" },
    { showLabel: false, uuid: "birmingham-15-rmas", show: "off" },
  ]);
});

test("an ASR with no TopSky map lines writes neither tag list", () => {
  const map = convertAsrMap(["Fixes:DET:symbol", "PLUGIN:TopSky plugin:NoDraw:1"]);

  assert.equal("hideTags" in map, false);
  assert.equal("showTags" in map, false);
});

test("a converted profile carries no type key, which nothing reads", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-asr-"));
  try {
    const input = path.join(root, "ASRs");
    const output = path.join(root, "profiles");
    fs.mkdirSync(input, { recursive: true });
    fs.writeFileSync(path.join(input, "Heathrow.asr"), "Fixes:DET:symbol\r\n", "utf8");
    AsrFolderConverter.convertFolder(input, output);
    const profile = JSON.parse(fs.readFileSync(path.join(output, "Heathrow.stp"), "utf8"));

    assert.equal(Object.hasOwn(profile, "type"), false);
    assert.equal(profile.name, "Heathrow");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
