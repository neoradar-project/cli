import fs from "fs";
import path from "path";
import { readEuroScopeFile } from "./read";

// A controller loads a EuroScope profile (.prf) and an ASR; the converter reads the same two. The profile's
// Settings lines name the Tags.txt (SettingsfileTAGS), the symbology (SettingsfileSYMBOLOGY) and the General
// settings (Settingsfile); an ASR's TAGFAMILY line names the family its screen draws.

export type InputSource = "profile" | "ASR" | "override" | "decisions file";

export interface ResolvedFile {
  path: string;
  source: InputSource;
}

export interface Profile {
  file: string;
  settings: Map<string, string>;
  // The ASR of each fast key, in key order.
  fastKeys: { key: string; asr: string }[];
  recentFiles: string[];
}

// A profile path such as \..\..\Data\Settings\Tags.txt is relative to the profile's own folder, as EuroScope reads it.
export function resolveProfilePath(profileFile: string, raw: string): string {
  const value = raw.trim();
  if (/^[A-Za-z]:[\\/]/.test(value) || /^[\\/]{2}[^\\/]/.test(value)) return path.normalize(value);
  const folder = path.resolve(path.dirname(profileFile));
  const root = path.parse(folder).root;
  const kept = path.relative(root, folder).split(path.sep).filter((part) => part !== "");
  for (const part of value.split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part !== "..") kept.push(part);
    else if (kept.pop() === undefined) throw new Error(`the path ${value} in the profile ${profileFile} climbs above the root of ${folder}`);
  }
  return path.join(root, ...kept);
}

// The key a profile's saved screen choice is filed under: its path under the EuroScope root, the folder its
// \..\..\ settings paths climb to, so the same profile keys alike on every machine. No such path: its full path.
export function profileScreenKey(profile: Profile): string {
  const folder = path.resolve(path.dirname(profile.file));
  for (const raw of profile.settings.values()) {
    const climbs = raw.trim().split(/[\\/]+/).filter((part) => part !== "").findIndex((part) => part !== "..");
    const up = climbs < 0 ? 0 : climbs;
    if (up === 0 || /^[A-Za-z]:[\\/]/.test(raw.trim())) continue;
    let root = folder;
    for (let step = 0; step < up; step++) root = path.dirname(root);
    return `screen|${path.relative(root, path.resolve(profile.file)).split(path.sep).join("\\")}`;
  }
  return `screen|${path.normalize(path.resolve(profile.file))}`;
}

export function readProfile(file: string): Profile {
  if (!fs.existsSync(file)) throw new Error(`the profile ${file} does not exist`);
  const profile: Profile = { file, settings: new Map(), fastKeys: [], recentFiles: [] };
  for (const line of readEuroScopeFile(file).split(/\r?\n/)) {
    const fields = line.split("\t");
    if (fields[0] === "Settings" && fields.length >= 3) profile.settings.set(fields[1], fields.slice(2).join("\t"));
    else if (fields[0] === "ASRFastKeys" && fields.length >= 3) profile.fastKeys.push({ key: fields[1], asr: resolveProfilePath(file, fields[2]) });
    else if (fields[0] === "RecentFiles" && fields.length >= 3) profile.recentFiles.push(resolveProfilePath(file, fields[2]));
  }
  profile.fastKeys.sort((a, b) => Number(a.key) - Number(b.key) || a.key.localeCompare(b.key));
  return profile;
}

// The file a Settings line names, refused when the line is absent or the file is missing.
export function profileSetting(profile: Profile, key: string): string {
  const raw = profile.settings.get(key);
  if (raw === undefined) throw new Error(`the profile ${profile.file} has no "Settings ${key}" line`);
  const resolved = resolveProfilePath(profile.file, raw);
  if (!fs.existsSync(resolved)) throw new Error(`the profile ${profile.file} names ${resolved} as ${key}, and it does not exist`);
  return resolved;
}

export function readAsrFamily(file: string): string {
  if (!fs.existsSync(file)) throw new Error(`the ASR ${file} does not exist`);
  const line = readEuroScopeFile(file)
    .split(/\r?\n/)
    .find((candidate) => candidate.startsWith("TAGFAMILY:"));
  if (!line) throw new Error(`the ASR ${file} has no TAGFAMILY line`);
  return line.slice("TAGFAMILY:".length).trim();
}

export interface Screen {
  key: string;
  asr: string;
  family: string;
}

// The screens a profile offers: its fast keys, else its recent ASRs (each once). An ASR that is missing or names no
// family is refused, so a listed screen is always one the converter can read.
export function profileScreens(profile: Profile): Screen[] {
  const fromKeys = profile.fastKeys.map(({ key, asr }) => ({ key: `fast key ${key}`, asr }));
  const recent = [...new Set(profile.recentFiles)].map((asr, index) => ({ key: `recent ${index + 1}`, asr }));
  const listed = fromKeys.length > 0 ? fromKeys : recent;
  return listed.map(({ key, asr }) => ({ key, asr, family: readAsrFamily(asr) }));
}

// The screens grouped by family, in the order a family is first met.
export function screensByFamily(screens: Screen[]): { family: string; screens: Screen[] }[] {
  const groups: { family: string; screens: Screen[] }[] = [];
  for (const screen of screens) {
    const group = groups.find((candidate) => candidate.family === screen.family);
    if (group) group.screens.push(screen);
    else groups.push({ family: screen.family, screens: [screen] });
  }
  return groups;
}

export const screenName = (screen: Screen): string => `${screen.key} ${path.basename(screen.asr, path.extname(screen.asr))}`;
