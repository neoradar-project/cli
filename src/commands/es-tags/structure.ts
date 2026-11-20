import fs from "fs";

import { Symbology } from "./symbology";
import { TAG_TYPES } from "./tags-file";
import { readEuroScopeFile } from "./read";

// Tag types and tagging levels are EuroScope structure every family has, so they map by a fixed rule and are
// never asked. The rule follows the manual's TAG Editor page and the level forcing at 0x43aad0, adjusted by the
// options of the screen's General settings file.

type Condition = unknown[];

export type SettingName =
  | "allowAssumedTagDown"
  | "allowConcernedTagDown"
  | "allowCorrelatedTagDown"
  | "showDetailedOverUntagged"
  | "doNotUseAcceptedColor"
  | "doNotUseRefusedColor"
  | "transparentTagBackground"
  | "transparentDetailedTagBackground"
  | "transparentDetailedTagSelectedItemBackground"
  | "useArrDepTagBgColor"
  | "transparentAcListBackground"
  | "transparentAcListSelectedBackground";

export type EsSettings = Record<SettingName, boolean> & {
  // Where each value came from: the file and line, or the default.
  sources: Record<SettingName, string>;
};

// The setting's key in the file and the UK AC screen's value (Settings/AC/AC_General.txt), the default.
const SETTINGS: [SettingName, string, boolean][] = [
  ["allowAssumedTagDown", "m_AllowAssumedACTagDown", false],
  ["allowConcernedTagDown", "m_AllowConcernedACTagDown", true],
  ["allowCorrelatedTagDown", "m_AllowCorrelatedTAGDown", true],
  ["showDetailedOverUntagged", "m_ShowDetailedOverUntagged", true],
  ["doNotUseAcceptedColor", "m_DoNotUseAcceptedColor", false],
  ["doNotUseRefusedColor", "m_DoNotUseRefusedColor", false],
  ["transparentTagBackground", "m_TransparentTagBackground", true],
  ["transparentDetailedTagBackground", "m_TransparentDetailedTagBackground", false],
  ["transparentDetailedTagSelectedItemBackground", "m_TransparentDetailedTagSelectedItemBackground", true],
  ["useArrDepTagBgColor", "m_UseArrDepTagBgColor", false],
  ["transparentAcListBackground", "SET_TransparentAcListBackground", true],
  ["transparentAcListSelectedBackground", "m_TransparentAcListSelectedBackground", false],
];

export const DEFAULT_SOURCE = "default, the UK AC screen's value";

export const settingKey = (name: SettingName): string => SETTINGS.find(([candidate]) => candidate === name)![1];

export function defaultSettings(): EsSettings {
  const settings = { sources: {} } as EsSettings;
  for (const [name, , value] of SETTINGS) {
    settings[name] = value;
    settings.sources[name] = DEFAULT_SOURCE;
  }
  return settings;
}

// Reads the options from a EuroScope General settings file (key:value lines); an option the file does not
// hold keeps its default, and a value other than 0 or 1 is refused.
export function readEsSettings(file: string): EsSettings {
  const settings = defaultSettings();
  readEuroScopeFile(file)
    .split(/\r?\n/)
    .forEach((line, index) => {
      const separator = line.indexOf(":");
      if (separator < 0) return;
      const key = line.slice(0, separator).trim();
      const known = SETTINGS.find(([, settingKey]) => settingKey === key);
      if (!known) return;
      const value = line.slice(separator + 1).trim();
      if (value !== "0" && value !== "1") throw new Error(`${file} line ${index + 1}: ${key} is ${value}, not 0 or 1`);
      settings[known[0]] = value === "1";
      settings.sources[known[0]] = `${file} line ${index + 1}`;
    });
  return settings;
}

export const settingLine = (settings: EsSettings, name: SettingName): string => `${settingKey(name)}: ${settings[name] ? 1 : 0} (${settings.sources[name]})`;

export function settingLines(settings: EsSettings, names: SettingName[]): string[] {
  return names.map((name) => settingLine(settings, name));
}

export const LEVEL_SETTINGS: SettingName[] = ["allowAssumedTagDown", "allowConcernedTagDown", "allowCorrelatedTagDown", "showDetailedOverUntagged"];

export interface Structure {
  settings: EsSettings;
  // The Datablock colours, when a symbology file is given.
  symbology?: Symbology;
}

export const defaultStructure = (): Structure => ({ settings: defaultSettings() });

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
  applyWhen: Condition;
}

// The converter writes the airborne section alone, from the five radar types.
export function usedTypes(): UsedType[] {
  return [0, 1, 2, 3, 4].map((tagType) => ({ tagType, applyWhen: RADAR_TYPE_SELECTORS[tagType] }));
}

export function typesLeftOut(): { tagTypes: number[]; why: string }[] {
  return [
    { tagTypes: [FLIGHT_PLAN_TRACK], why: "NeoRadar draws no flight-plan-only track" },
    { tagTypes: [GROUND_S_MODE, GROUND_NO_RADAR], why: "ground tags are authored separately: a Tags.txt cannot describe NeoRadar's ground section" },
  ];
}

const NOT_ASSUMED = ["kUnconcerned", "kNotified", "kIntruder", "kConcerned", "kRedundant"];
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
