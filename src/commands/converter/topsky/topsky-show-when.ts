import { layerSlug } from "../../../helper/layer-file";
import { ActivationRule, foldSchedules, parseActive } from "./topsky-active";
import { TopSkyLine, warn } from "./topsky-lexer";

// A condition as the client reads it: the package's condition language, written as JSON.
export type Condition = unknown[] | string;

// The empty condition, which always holds: TopSky's ACTIVE:1.
export const ALWAYS: Condition = [];

// What one ACTIVE or AND_ACTIVE line states for a map. The areas grammar, plus the three a map
// alone can carry; each list entry is its alternatives, TopSky's `|`.
type Entries = string[][];
type MapRule =
  | { kind: "always" }
  | { kind: "position"; yours: Entries; notYours: Entries; online: Entries; notOnline: Entries }
  | { kind: "callsign"; yours: Entries; notYours: Entries; online: Entries; notOnline: Entries }
  | { kind: "runways"; arr: Entries; notArr: Entries; dep: Entries; notDep: Entries }
  | { kind: "schedule"; rule: Extract<ActivationRule, { kind: "schedule" }> }
  | { kind: "aup"; ids: Entries; secondary: Entries }
  | { kind: "area"; active: Entries; notActive: Entries }
  | { kind: "map"; same: boolean; uuid: string };

// One arm: an ACTIVE line and the AND_ACTIVE lines under it, every one of which must hold.
export interface ShowWhenArm {
  lines: TopSkyLine[];
  rules: (MapRule | null)[];
}

export interface ShowWhenContext {
  // The IANA zone a map's daylight-saving schedule triple folds into.
  timezone: string;
  // The sector file's [POSITIONS] ids; absent when the run has no sector file to read.
  positions?: ReadonlySet<string>;
}

// TopSky's lists are regexes over whole names; a plain name and names joined by `|` are read.
const PLAIN_NAME = /^[A-Za-z0-9_]+$/;

// What a line that cannot be read leaves undrawn, said in its warning.
const NEVER_SHOWS_THE_MAP = "this line never shows the map";

function entriesOf(line: TopSkyLine, field: string | undefined, what: string, consequence: string): Entries | null {
  const text = (field ?? "").trim();
  if (!text || text === "*") return [];
  const entries: Entries = [];
  for (const entry of text.split(/[,;]/).map((part) => part.trim())) {
    if (!entry || entry === "*") continue;
    const alternatives = entry.split("|").map((part) => part.trim());
    if (alternatives.some((name) => !PLAIN_NAME.test(name))) {
      warn(line, `${what} entry "${entry}" is a regular expression, which a map condition does not read, so ${consequence}`);
      return null;
    }
    entries.push([...new Set(alternatives)]);
  }
  return entries;
}

function listsOf(line: TopSkyLine, fields: (string | undefined)[], what: string, consequence = NEVER_SHOWS_THE_MAP): Entries[] | null {
  const lists: Entries[] = [];
  for (const field of fields) {
    const entries = entriesOf(line, field, what, consequence);
    if (!entries) return null;
    lists.push(entries);
  }
  return lists;
}

/** One ACTIVE or AND_ACTIVE line to the rule it states, or null after a warning naming why it is not read. */
export function parseMapActive(line: TopSkyLine, context: ShowWhenContext): MapRule | null {
  const fields = line.fields;
  const first = (fields[1] ?? "").trim().toUpperCase();

  if (first === "ID" || first === "CALLSIGN") {
    const lists = listsOf(line, fields.slice(2, 6), `ACTIVE:${first}`);
    if (!lists) return null;
    const [yours, notYours, online, notOnline] = lists;
    if (first === "ID") warnOfUnknownPositions(line, lists, context);
    return { kind: first === "ID" ? "position" : "callsign", yours, notYours, online, notOnline };
  }

  if (first === "RWY") {
    const upper = fields.map((field) => (field ?? "").trim().toUpperCase());
    const arrAt = upper.indexOf("ARR");
    const depAt = upper.indexOf("DEP");
    if (arrAt < 0 || depAt < arrAt) {
      warn(line, "ACTIVE:RWY needs ARR and DEP lists, so this line never shows the map");
      return null;
    }
    const lists = listsOf(line, [fields[arrAt + 1], depAt > arrAt + 2 ? fields[arrAt + 2] : undefined, fields[depAt + 1], fields[depAt + 2]], "ACTIVE:RWY");
    if (!lists) return null;
    const [arr, notArr, dep, notDep] = lists;
    return { kind: "runways", arr, notArr, dep, notDep };
  }

  if (first === "AUP") {
    const lists = listsOf(line, [fields[2], fields[3]], "ACTIVE:AUP");
    if (!lists) return null;
    if (lists[0].length === 0) {
      warn(line, "ACTIVE:AUP names no area, so this line never shows the map");
      return null;
    }
    return { kind: "aup", ids: lists[0], secondary: lists[1] };
  }

  if (first === "AREA") {
    const lists = listsOf(line, [fields[2], fields[3]], "ACTIVE:AREA");
    if (!lists) return null;
    return { kind: "area", active: lists[0], notActive: lists[1] };
  }

  if (first === "MAP") {
    const type = (fields[2] ?? "").trim();
    const target = fields.slice(3).join(":").trim();
    const slash = target.indexOf("\\");
    if ((type !== "=" && type !== "!") || slash <= 0) {
      warn(line, "ACTIVE:MAP needs = or ! and Folder\\Map, so this line never shows the map");
      return null;
    }
    return { kind: "map", same: type === "=", uuid: layerSlug(`${target.slice(slash + 1)}-${target.slice(0, slash)}`) };
  }

  if (first === "NOTAM" || first === "NOTAM_GROUP" || first === "AUP_GROUP") {
    warn(line, `ACTIVE:${first} has no source the client reads, so this line never shows the map`);
    return null;
  }

  const rule = parseActive(line);
  if (!rule) return null;
  if (rule.kind === "always") return { kind: "always" };
  if (rule.kind === "schedule") {
    if (rule.lowerFt !== undefined || rule.upperFt !== undefined || rule.userText !== undefined) {
      warn(line, "a map's schedule takes no limits or text, so they are not written");
    }
    return { kind: "schedule", rule };
  }
  warn(line, `ACTIVE:${first} is not read for a map, so this line never shows the map`);
  return null;
}

/**
 * A FILTER_ID or FILTER_CALLSIGN line as the condition the drawings after it are drawn under, its
 * four lists read as ACTIVE:ID's and ACTIVE:CALLSIGN's are. [] when every list is "*", and
 * ["unread", line] after a warning when a list cannot be read, which the client never draws.
 */
export function filterConditionOf(line: TopSkyLine, context: ShowWhenContext): Condition {
  const lists = listsOf(line, line.fields.slice(1, 5), line.keyword, "what follows it in the map is never drawn");
  if (!lists) return ["unread", line.raw.trim()];
  const [yours, notYours, online, notOnline] = lists;
  if (line.keyword === "FILTER_ID") warnOfUnknownPositions(line, lists, context);
  return and(conditionsOf({ kind: line.keyword === "FILTER_ID" ? "position" : "callsign", yours, notYours, online, notOnline }));
}

/** The showWhen of a drawing under an ID and a callsign filter: both when both are set, null for none. */
export function filtersShowWhen(id: Condition | null, callsign: Condition | null): Condition | null {
  const condition = and([id, callsign].filter((filter): filter is Condition => filter !== null));
  return isAlways(condition) ? null : condition;
}

function warnOfUnknownPositions(line: TopSkyLine, lists: Entries[], context: ShowWhenContext) {
  if (!context.positions) return;
  const unknown = [...new Set(lists.flat(2))].filter((id) => !context.positions!.has(id));
  if (unknown.length > 0) {
    warn(line, `names position ${unknown.join(", ")}, which the sector file's [POSITIONS] does not define, so that part never matches`);
  }
}

/**
 * A map's arms to its showWhen: the arms joined by OR, each the AND of its lines. ACTIVE:1 is []
 * and stands alone. An arm with a line that could not be read is dropped, and a map left with no
 * arm is written ["unread", ...] with its lines, which the client reports and never shows.
 */
export function showWhenOf(arms: ShowWhenArm[], context: ShowWhenContext): Condition {
  if (arms.length === 0) return ALWAYS;

  const readable = arms.filter((arm) => arm.rules.every((rule) => rule !== null)) as { lines: TopSkyLine[]; rules: MapRule[] }[];
  if (readable.length === 0) return ["unread", arms.flatMap((arm) => arm.lines.map((line) => line.raw.trim())).join(" | ")];

  const always = readable.find((arm) => arm.rules.some((rule) => rule.kind === "always"));
  if (always) {
    if (arms.length > 1) warn(always.lines[0], "ACTIVE:1 cannot be used with other ACTIVE lines, so the map is always shown");
    return ALWAYS;
  }

  const conditions = foldedSchedules(readable, context.timezone).map((rules) => and(rules.flatMap(conditionsOf)));
  if (conditions.some(isAlways)) return ALWAYS;
  return or(conditions);
}

/**
 * An area's activation rule as the condition its entry's when holds, read as a map's ACTIVE line is.
 * ACTIVE:NOTAM has no source the client reads, so it is written ["unread", line], never active.
 */
export function conditionOfActivation(rule: ActivationRule): Condition {
  const entries = (names: string[]): Entries => names.map((name) => [name]);
  switch (rule.kind) {
    case "always":
      return ALWAYS;
    case "notam":
      return ["unread", `ACTIVE:NOTAM:${rule.icao}:${rule.text}`];
    case "aup":
      return has("aupAreas", rule.ref);
    case "schedule":
      return and(conditionsOf({ kind: "schedule", rule }));
    case "position":
      return and(conditionsOf({
        kind: "position",
        yours: entries(rule.yours),
        notYours: entries(rule.notYours),
        online: entries(rule.online),
        notOnline: entries(rule.notOnline),
      }));
    case "runways":
      return and(conditionsOf({ kind: "runways", arr: entries(rule.arr), notArr: entries(rule.notArr), dep: entries(rule.dep), notDep: entries(rule.notDep) }));
  }
}

// A map whose every arm is one schedule is the daylight-saving split the areas fold too.
function foldedSchedules(arms: { rules: MapRule[] }[], zone: string): MapRule[][] {
  if (!arms.every((arm) => arm.rules.length === 1 && arm.rules[0].kind === "schedule")) return arms.map((arm) => arm.rules);
  const rules = arms.map((arm) => (arm.rules[0] as Extract<MapRule, { kind: "schedule" }>).rule);
  return foldSchedules(rules, zone).rules.map((rule) => [{ kind: "schedule", rule } as MapRule]);
}

function conditionsOf(rule: MapRule): Condition[] {
  switch (rule.kind) {
    case "always":
      return [];
    case "position":
      return controllerParts(rule, "myPosition", "onlinePositions", listEntry);
    case "callsign":
      return controllerParts(rule, "myCallsignEntry", "onlineCallsigns", callsignEntry);
    case "runways":
      return [
        ...allOf(rule.arr, "arrivalRunways"),
        ...noneOf(rule.notArr, "arrivalRunways"),
        ...allOf(rule.dep, "departureRunways"),
        ...noneOf(rule.notDep, "departureRunways"),
      ];
    case "schedule": {
      const { from, to, days, start, end, zone } = rule.rule;
      return [["within", zone, { from, to, days, start, end }]];
    }
    case "aup": {
      const first = or(rule.ids.flat().map((id) => has("aupAreas", id)));
      if (rule.secondary.length === 0) return [first];
      return [or([first, and([...noneOf(rule.ids, "aupAreas"), or(rule.secondary.flat().map((id) => has("aupAreas", id)))])])];
    }
    case "area":
      return [...allOf(rule.active, "activeAreas"), ...noneOf(rule.notActive, "activeAreas")];
    case "map":
      return [rule.same ? has("shownItems", rule.uuid) : ["NOT", [has("shownItems", rule.uuid)]]];
  }
}

// Yours and not-yours read the controller's own; online needs every entry, not-online none.
function controllerParts(
  rule: { yours: Entries; notYours: Entries; online: Entries; notOnline: Entries },
  own: string,
  online: string,
  spell: Spelling
): Condition[] {
  const parts: Condition[] = [];
  if (rule.yours.length > 0) parts.push(oneOf(own, rule.yours.flat(), spell));
  if (rule.notYours.length > 0) parts.push(["NOT", [oneOf(own, rule.notYours.flat(), spell)]]);
  parts.push(...allOf(rule.online, online, spell), ...noneOf(rule.notOnline, online, spell));
  return parts;
}

// How a name is written as one entry of a session list.
type Spelling = (name: string) => string;

// A session list is space-joined, so a name is one entry with each run of whitespace an underscore, as the client lists it.
export const listEntry: Spelling = (name) => name.trim().split(/\s+/).join("_");

// TopSky compares callsigns with each run of underscores as one, as myCallsignEntry and onlineCallsigns spell them.
export const callsignEntry: Spelling = (name) => listEntry(name).replace(/_+/g, "_");

const has = (key: string, entry: string, spell: Spelling = listEntry): Condition => ["has", key, spell(entry)];

const oneOf = (key: string, names: string[], spell: Spelling): Condition => {
  const distinct = [...new Set(names.map(spell))];
  return distinct.length === 1 ? ["==", key, distinct[0]] : ["in", key, distinct.join(" ")];
};

// Every entry holds: one of its alternatives is in the list.
const allOf = (entries: Entries, key: string, spell: Spelling = listEntry): Condition[] =>
  entries.map((alternatives) => or([...new Set(alternatives.map(spell))].map((name) => has(key, name, spell))));

// No entry holds: none of any of its alternatives is in the list.
const noneOf = (entries: Entries, key: string, spell: Spelling = listEntry): Condition[] =>
  entries.length === 0 ? [] : [["NOT", [...new Set(entries.flat().map(spell))].map((name) => has(key, name, spell))]];

const isAlways = (condition: Condition): boolean => Array.isArray(condition) && condition.length === 0;

const and = (conditions: Condition[]): Condition => {
  const parts = conditions.filter((condition) => !isAlways(condition));
  return parts.length === 0 ? ALWAYS : parts.length === 1 ? parts[0] : ["AND", parts];
};

const or = (conditions: Condition[]): Condition => (conditions.length === 1 ? conditions[0] : ["OR", conditions]);
