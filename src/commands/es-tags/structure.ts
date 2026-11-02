import fs from "fs";

import { TAG_TYPES } from "./tags-file";

// Tag types and tagging levels are EuroScope structure every family has, so they map by a fixed rule and are
// never asked. The rule follows the manual's TAG Editor page and the level forcing at 0x43aad0, adjusted by the
// four options of the screen's General settings file.

type Condition = unknown[];

export type Screen = "radar" | "ground";

export interface EsSettings {
  allowAssumedTagDown: boolean;
  allowConcernedTagDown: boolean;
  allowCorrelatedTagDown: boolean;
  showDetailedOverUntagged: boolean;
  // Where each value came from: the file and line, or the default.
  sources: Record<SettingName, string>;
}

type SettingName = "allowAssumedTagDown" | "allowConcernedTagDown" | "allowCorrelatedTagDown" | "showDetailedOverUntagged";

const SETTING_KEYS: [SettingName, string][] = [
  ["allowAssumedTagDown", "m_AllowAssumedACTagDown"],
  ["allowConcernedTagDown", "m_AllowConcernedACTagDown"],
  ["allowCorrelatedTagDown", "m_AllowCorrelatedTAGDown"],
  ["showDetailedOverUntagged", "m_ShowDetailedOverUntagged"],
];

// The UK AC screen's values (Settings/AC/AC_General.txt).
const DEFAULTS: Record<SettingName, boolean> = {
  allowAssumedTagDown: false,
  allowConcernedTagDown: true,
  allowCorrelatedTagDown: true,
  showDetailedOverUntagged: true,
};

export const DEFAULT_SOURCE = "default, the UK AC screen's value";

export function defaultSettings(): EsSettings {
  const sources = {} as Record<SettingName, string>;
  for (const [name] of SETTING_KEYS) sources[name] = DEFAULT_SOURCE;
  return { ...DEFAULTS, sources };
}

// Reads the four options from a EuroScope General settings file (key:value lines); an option the file does not
// hold keeps its default, and a value other than 0 or 1 is refused.
export function readEsSettings(file: string): EsSettings {
  const settings = defaultSettings();
  fs.readFileSync(file, "latin1")
    .split(/\r?\n/)
    .forEach((line, index) => {
      const separator = line.indexOf(":");
      if (separator < 0) return;
      const key = line.slice(0, separator).trim();
      const known = SETTING_KEYS.find(([, settingKey]) => settingKey === key);
      if (!known) return;
      const value = line.slice(separator + 1).trim();
      if (value !== "0" && value !== "1") throw new Error(`${file} line ${index + 1}: ${key} is ${value}, not 0 or 1`);
      settings[known[0]] = value === "1";
      settings.sources[known[0]] = `${file} line ${index + 1}`;
    });
  return settings;
}

export function settingLines(settings: EsSettings): string[] {
  return SETTING_KEYS.map(([name, key]) => `${key}: ${settings[name] ? 1 : 0} (${settings.sources[name]})`);
}

export interface Structure {
  screen: Screen;
  noRadar: boolean;
  settings: EsSettings;
}

export const defaultStructure = (): Structure => ({ screen: "radar", noRadar: false, settings: defaultSettings() });

const MODE_S: Condition = ["AND", [[">=", "radarCoverage", "4"], ["in", "surveillanceCapability", "3 4"]]];
const FILED_MODE_S: Condition = ["in", "surveillanceCapability", "3 4"];
const CORRELATED: Condition = ["in", "correlationState", "2 3"];

// EuroScope's decision tree for a radar screen in catalog keys.
export const RADAR_TYPE_SELECTORS: Record<number, Condition> = {
  0: ["==", "correlationState", "0"],
  1: ["AND", [["==", "correlationState", "1"], ["NOT", [MODE_S]]]],
  2: ["AND", [["==", "correlationState", "1"], MODE_S]],
  3: ["AND", [CORRELATED, ["NOT", [FILED_MODE_S]]]],
  4: ["AND", [CORRELATED, FILED_MODE_S]],
};

export const UNIDENTIFIED_TYPES = [0, 1, 2];
export const FLIGHT_PLAN_TRACK = 5;
export const GROUND_S_MODE = 6;
export const GROUND_NO_RADAR = 7;

export interface UsedType {
  tagType: number;
  applyWhen?: Condition;
}

// The tag types the screen draws: the five radar types on a radar screen, the one ground type on a ground screen.
export function usedTypes(structure: Structure): UsedType[] {
  if (structure.screen === "ground") return [{ tagType: structure.noRadar ? GROUND_NO_RADAR : GROUND_S_MODE }];
  return [0, 1, 2, 3, 4].map((tagType) => ({ tagType, applyWhen: RADAR_TYPE_SELECTORS[tagType] }));
}

export function typesLeftOut(structure: Structure): { tagType: number; why: string }[] {
  const leftOut = [{ tagType: FLIGHT_PLAN_TRACK, why: "NeoRadar draws no flight-plan-only track" }];
  if (structure.screen === "radar") {
    leftOut.push({ tagType: GROUND_S_MODE, why: "EuroScope uses it only on a screen in a ground mode, and this is a radar screen (--screen radar)" });
    leftOut.push({ tagType: GROUND_NO_RADAR, why: "EuroScope uses it only on a screen in a ground mode, and this is a radar screen (--screen radar)" });
  } else {
    const other = structure.noRadar ? GROUND_S_MODE : GROUND_NO_RADAR;
    leftOut.push({ tagType: other, why: structure.noRadar ? "the screen has no radar (--no-radar)" : "the screen has radar (no --no-radar)" });
    for (const tagType of [0, 1, 2, 3, 4]) leftOut.push({ tagType, why: "EuroScope uses the radar types only on a radar screen, and this is a ground screen (--screen ground)" });
  }
  return leftOut;
}

const NOT_ASSUMED = ["kUnconcerned", "kNotified", "kIntruder", "kConcerned"];
const ASSUMED = ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer"];
// EuroScope's attention states 1 and 2 (coordinated, entry soon), which m_AllowConcernedACTagDown forces up.
// An intruder is not one: EuroScope has no such state and leaves it Untagged.
const CONCERNED = ["kNotified", "kConcerned"];

export interface LevelStates {
  // undefined: every state; an empty list: the level is never shown.
  untagged: string[] | undefined;
  tagged: string[] | undefined;
  detailed: string[] | undefined;
}

// The attention states each level serves. An unidentified track is always Untagged (the manual: it cannot be
// tagged up), so it has no Tagged level and its Untagged rows serve every state.
export function levelStates(tagType: number, settings: EsSettings): LevelStates {
  if (UNIDENTIFIED_TYPES.includes(tagType)) {
    return { untagged: undefined, tagged: [], detailed: settings.showDetailedOverUntagged ? undefined : [] };
  }
  let untagged = [...NOT_ASSUMED];
  let tagged = [...ASSUMED];
  if (!settings.allowConcernedTagDown) {
    untagged = untagged.filter((state) => !CONCERNED.includes(state));
    tagged = [...tagged, ...CONCERNED];
  }
  if (!settings.allowCorrelatedTagDown) {
    tagged = [...tagged, ...untagged];
    untagged = [];
  }
  return { untagged, tagged, detailed: settings.showDetailedOverUntagged ? undefined : tagged };
}

export const typeName = (tagType: number): string => TAG_TYPES[tagType];
