import { DatablockColour, Symbology } from "./symbology";
import { EsSettings, settingLine } from "./structure";
import { TagItemRender } from "./tables";
import { TagItemLine, TagSlot } from "./tags-file";

// A symbology's Datablock colours as EuroScope uses them (the study's 0x480d30 and the tag drawer 0x438e20):
// an item of a track with no flight plan (tag types 0 to 2) is always "non concerned"; otherwise squawk 7700 makes
// every item "emergency", then the item's colouring field decides (2 even/odd level, 9 arrival/departure, 3 to 8
// user 1 to 6), then the warning items take "information", the coordination items their coordination colour, and
// every other item the attention-state colour. Plugin items take the attention-state colour.

type Condition = unknown[];
type Rgb = [number, number, number];

export interface ColourDecisionChoice {
  id: string;
  label: string;
  differs: string;
}

export interface ColourQuestion {
  key: string;
  name: string;
  shows: string;
  where: string[];
  choices: ColourDecisionChoice[];
}

export interface DrawnItem {
  item: TagItemLine;
  slot: TagSlot;
  where: string;
}

// Built-in items EuroScope colours "information" (0x480d30): radio failure, hijack, squawk error, DUPE, the
// compound warning, CLAM, RAM, non-RVSM, MSAW and the manual coordination flag.
const INFORMATION_ITEMS = [6, 7, 18, 27, 42, 65, 67, 68, 77, 89];
const ASSIGNED_SQUAWK = 60;
// Coordination-coloured items and the negotiation kind each shows (1 level, 2 point, undefined either).
const COORDINATION_ITEMS: Record<number, string | undefined> = { 26: undefined, 64: undefined, 28: "2", 48: "2", 51: "2", 29: "1", 31: "1", 49: "1", 52: "1", 75: "1" };
const UNIDENTIFIED = [0, 1, 2];

const isBuiltin = (item: TagItemLine): boolean => item.itemPlugin === "";
const NOT_EMERGENCY: Condition = ["NOT", [["==", "squawk", "7700"]]];

export const COLOUR_KEYS = {
  redundant: "colour|redundant",
  intruder: "colour|kIntruder",
  coordination: "colour|coordination",
  evenOdd: "colour|even-odd",
  arrivalsDepartures: "colour|arrivals-departures",
  arrDepBackground: "colour|arrival-departure-background",
  tagBackground: "colour|tag-background",
  leaderConcerned: "colour|leader-notified-concerned",
};

const ARR_DEP_CHOICES: ColourDecisionChoice[] = [
  { id: "my-airports", label: "isMyArrival and isMyDeparture (an arrival at, a departure from one of my airports)", differs: "EuroScope asks whether the airport has an active arrival or departure runway; NeoRadar whether it is one of my airports" },
  { id: "station", label: "isArrival and isDeparture (an arrival at, a departure from a station airport)", differs: "EuroScope asks whether the airport has an active arrival or departure runway; NeoRadar whether it is a station airport" },
  { id: "none", label: "nothing: these items keep the attention colours", differs: "the arrival and departure colours are not used" },
];

// What the colouring asks: only what has no exact equivalent and is used by what the draft draws.
export function colourQuestions(symbology: Symbology, settings: EsSettings, drawn: DrawnItem[]): ColourQuestion[] {
  const questions: ColourQuestion[] = [];
  const colour = (name: string) => symbology.datablock.get(name);
  const correlated = drawn.filter(({ slot, item }) => !UNIDENTIFIED.includes(slot.tagType) && isBuiltin(item));
  const where = (filter: (entry: DrawnItem) => boolean): string[] => [...new Set(correlated.filter(filter).map((entry) => entry.where))];

  if (colour("redundant")) {
    questions.push({
      key: COLOUR_KEYS.redundant,
      name: "the Datablock colour redundant",
      shows: "EuroScope's colour for a flight handed off by me (its states 6 and 7), which kRedundant always takes, and, in the default colouring, one I am handing off (state 4)",
      where: [`${symbology.file} line ${colour("redundant")!.line}`],
      choices: [
        { id: "outgoing-transfer", label: "kOutgoingTransfer takes it", differs: "kOutgoingTransfer is a handoff still pending; EuroScope's second colouring mode shows a handoff from me in the assumed colour" },
        { id: "none", label: "not used: kOutgoingTransfer takes the assumed colour", differs: "a handoff from me looks assumed, as in EuroScope's second colouring mode" },
      ],
    });
  }
  questions.push({
    key: COLOUR_KEYS.intruder,
    name: "the colour of the kIntruder attention state",
    shows: "NeoRadar's kIntruder (in my airspace, not tracked by me) has no EuroScope state of its own",
    where: [symbology.file],
    choices: [
      { id: "non-concerned", label: "non concerned", differs: "as a flight that is not mine" },
      { id: "notified", label: "notified", differs: "as a flight concerned with my sector" },
    ],
  });
  // A colouring field of 2 to 9 comes first in EuroScope, so such an item never shows a coordination colour.
  if (colour("notified") && colour("non concerned")) {
    questions.push({
      key: COLOUR_KEYS.leaderConcerned,
      name: "the leader line colour of kNotified and kConcerned",
      shows: "EuroScope draws the leader line non concerned for a flight whose sector entry is 15 minutes or more away (its state 1) and notified for one nearer (state 2); NeoRadar's kNotified and kConcerned are not split by time",
      where: [symbology.file],
      choices: [
        { id: "notified", label: "notified for both", differs: "as EuroScope's state 2: a flight far from entering also gets the notified line" },
        { id: "non-concerned", label: "non concerned for both", differs: "as EuroScope's state 1: a flight about to enter also gets the non concerned line" },
        { id: "notified-concerned-split", label: "non concerned for kNotified, notified for kConcerned", differs: "reads kNotified as the early and kConcerned as the near state, which NeoRadar does not define by time" },
      ],
    });
  }
  const coordinationWhere = where(({ item }) => item.itemId in COORDINATION_ITEMS && item.colourMode < 2);
  if (coordinationWhere.length > 0 && ["ongoing requested by me", "ongoing requested by other", "ongoing accepted", "ongoing refused"].some((name) => colour(name))) {
    questions.push({
      key: COLOUR_KEYS.coordination,
      name: "the Datablock coordination colours",
      shows: "ongoing requested by me, requested by other, accepted and refused, on the sector indicator and the entry and exit point and level items",
      where: coordinationWhere,
      choices: [
        { id: "by-negotiation", label: "copies of each item coloured by coordinationState (2 by me, 1 by other, 3 accepted, 4 refused), a level or point item also by coordinationKind", differs: "NeoRadar holds one negotiation per flight, not one for the entry and one for the exit; a manual (telephone) coordination has no state of its own" },
        { id: "none", label: "nothing: these items keep the attention colours", differs: "the coordination colours are not used" },
      ],
    });
  }
  const evenOddWhere = where(({ item }) => item.colourMode === 2);
  const even = colour("even flight level");
  const odd = colour("odd flight level");
  if (evenOddWhere.length > 0 && !(even && odd && sameRgb(even.rgb, odd.rgb))) {
    questions.push({
      key: COLOUR_KEYS.evenOdd,
      name: "the Datablock colours even flight level and odd flight level",
      shows: "EuroScope picks one by whether the temporary or final altitude in thousands of feet is even or odd",
      where: evenOddWhere,
      choices: [
        { id: "even", label: "the even colour always", differs: "no catalog key gives the parity of a level" },
        { id: "odd", label: "the odd colour always", differs: "no catalog key gives the parity of a level" },
        { id: "none", label: "nothing: these items keep the attention colours", differs: "the even and odd colours are not used" },
      ],
    });
  }
  const arrDepWhere = where(({ item }) => item.colourMode === 9);
  if (arrDepWhere.length > 0) {
    questions.push({ key: COLOUR_KEYS.arrivalsDepartures, name: "the Datablock colours arrivals and departures", shows: "EuroScope's colour for a flight to an airport with an active arrival runway, or from one with an active departure runway", where: arrDepWhere, choices: ARR_DEP_CHOICES });
  }
  if (settings.useArrDepTagBgColor) {
    questions.push({ key: COLOUR_KEYS.arrDepBackground, name: "the Datablock colours arrival background and departure background", shows: `EuroScope's tag background for an arrival or a departure (${settingLine(settings, "useArrDepTagBgColor")})`, where: [symbology.file], choices: ARR_DEP_CHOICES });
  }
  if (!settings.transparentTagBackground) {
    questions.push({
      key: COLOUR_KEYS.tagBackground,
      name: "the background of an Untagged or Tagged tag",
      shows: `EuroScope draws one (${settingLine(settings, "transparentTagBackground")}); the study does not say which colour`,
      where: [symbology.file],
      choices: [
        { id: "detailed-background", label: "the detailed background colour", differs: "the colour EuroScope uses for this is not known" },
        { id: "none", label: "no background", differs: "as with a transparent tag background" },
      ],
    });
  }
  return questions;
}

const sameRgb = (a: Rgb, b: Rgb): boolean => a.every((value, index) => value === b[index]);

export interface ColourContext {
  symbology: Symbology;
  settings: EsSettings;
  choice: (key: string) => string | undefined;
  // Datablock name to what it became, for the report.
  uses: Map<string, Set<string>>;
}

export function newColourContext(symbology: Symbology, settings: EsSettings, choice: (key: string) => string | undefined): ColourContext {
  return { symbology, settings, choice, uses: new Map() };
}

function use(context: ColourContext, name: string, what: string): Rgb | undefined {
  const entry = context.symbology.datablock.get(name);
  if (!entry) return undefined;
  if (!context.uses.has(name)) context.uses.set(name, new Set());
  context.uses.get(name)!.add(what);
  return entry.rgb;
}

interface Branch {
  when?: Condition;
  color: Rgb;
}

// The branches an item's colour takes, in EuroScope's order; none: the style variant's colour stands.
function branches(context: ColourContext, item: TagItemLine, slot: TagSlot, label: string): Branch[] {
  if (!isBuiltin(item) || UNIDENTIFIED.includes(slot.tagType)) return [];
  const mode = item.colourMode;
  if (mode === 2) {
    const even = context.symbology.datablock.get("even flight level");
    const odd = context.symbology.datablock.get("odd flight level");
    if (even && odd && sameRgb(even.rgb, odd.rgb)) {
      use(context, "odd flight level", `${label} (colouring even/odd level, the same colour as even)`);
      return [{ color: use(context, "even flight level", `${label} (colouring even/odd level)`)! }];
    }
    const picked = context.choice(COLOUR_KEYS.evenOdd);
    if (picked === "even" || picked === "odd") return [{ color: use(context, `${picked} flight level`, `${label} (colouring even/odd level, always ${picked})`)! }].filter((branch) => branch.color);
    return [];
  }
  if (mode === 9) {
    const picked = context.choice(COLOUR_KEYS.arrivalsDepartures);
    if (picked !== "my-airports" && picked !== "station") return [];
    const [arrival, departure] = picked === "my-airports" ? ["isMyArrival", "isMyDeparture"] : ["isArrival", "isDeparture"];
    const result: Branch[] = [];
    const arrivalColour = use(context, "arrivals", `${label} while ${arrival} is 1`);
    if (arrivalColour) result.push({ when: ["==", arrival, "1"], color: arrivalColour });
    const departureColour = use(context, "departures", `${label} while ${departure} is 1`);
    if (departureColour) result.push({ when: ["==", departure, "1"], color: departureColour });
    return result;
  }
  if (mode >= 3 && mode <= 8) {
    const color = use(context, `user ${mode - 2}`, label);
    return color ? [{ color }] : [];
  }
  if (INFORMATION_ITEMS.includes(item.itemId)) {
    const color = use(context, "information", label);
    return color ? [{ color }] : [];
  }
  if (item.itemId === ASSIGNED_SQUAWK) {
    const color = use(context, "information", `${label} while squawkMatchesAssigned is 0`);
    return color ? [{ when: ["==", "squawkMatchesAssigned", "0"], color }] : [];
  }
  if (item.itemId in COORDINATION_ITEMS && context.choice(COLOUR_KEYS.coordination) === "by-negotiation") {
    const kind = COORDINATION_ITEMS[item.itemId];
    const states: [string, string, boolean][] = [
      ["2", "ongoing requested by me", true],
      ["1", "ongoing requested by other", true],
      ["3", "ongoing accepted", !context.settings.doNotUseAcceptedColor],
      ["4", "ongoing refused", !context.settings.doNotUseRefusedColor],
    ];
    const result: Branch[] = [];
    for (const [state, name, used] of states) {
      if (!used) continue;
      const condition: Condition = ["==", "coordinationState", state];
      const when: Condition = kind ? ["AND", [condition, ["==", "coordinationKind", kind]]] : condition;
      const color = use(context, name, `${label} while coordinationState is ${state}${kind ? ` and coordinationKind ${kind}` : ""}`);
      if (color) result.push({ when, color });
    }
    return result;
  }
  return [];
}

// The rendered items with their EuroScope colour: one copy per colour, guarded so squawk 7700 always falls to the
// emergency style variant, and one uncoloured copy for the rest. An item with no colour of its own is unchanged.
export function colourRendered(context: ColourContext, item: TagItemLine, slot: TagSlot, rendered: TagItemRender[], label: string): TagItemRender[] {
  const found = branches(context, item, slot, label);
  if (found.length === 0) return rendered;
  const result: TagItemRender[] = [];
  for (const render of rendered) {
    const own = render.applyWhen as Condition | undefined;
    for (const branch of found) {
      const parts: Condition[] = [...(own ? [own] : []), ...(branch.when ? [branch.when] : []), NOT_EMERGENCY];
      result.push({ ...render, applyWhen: parts.length === 1 ? parts[0] : ["AND", parts], color: [...branch.color] });
    }
    const coloured = found.filter((branch) => branch.when).map((branch) => branch.when!);
    const rest: Condition = coloured.length === 0 ? ["==", "squawk", "7700"] : ["OR", [["==", "squawk", "7700"], ["NOT", coloured]]];
    result.push({ ...render, applyWhen: own ? ["AND", [own, rest]] : rest });
  }
  return result;
}

// Style variants, first match wins: an unidentified track, squawk 7700, any arrival and departure backgrounds,
// then the attention states. Every one carries the detailed background unless that is transparent, and the
// leader line (EuroScope's line from the target to the tag's primary item, drawn at the end of 0x438e20 on every
// level) in the colour 0x47ebe0 gives it: emergency on 7700, else states 0 and 1 non concerned, 2 and 3 notified,
// 4 and 5 assumed, 6 and 7 redundant; non concerned for a track with no flight plan. No detailedLeaderLineColor:
// the hovered tag's line is the same.
export function colourStyleVariants(context: ColourContext): Record<string, unknown>[] {
  const { settings } = context;
  const backgrounds: Record<string, unknown> = {};
  if (!settings.transparentDetailedTagBackground) {
    const detailed = use(context, "detailed background", `detailedBackgroundColor of every style variant (${settingLine(settings, "transparentDetailedTagBackground")})`);
    if (detailed) backgrounds.detailedBackgroundColor = detailed;
  }
  if (!settings.transparentTagBackground && context.choice(COLOUR_KEYS.tagBackground) === "detailed-background") {
    const normal = use(context, "detailed background", "backgroundColor of every style variant (a tag background, chosen)");
    if (normal) backgrounds.backgroundColor = normal;
  }

  const variants: Record<string, unknown>[] = [];
  const colours = (text: Rgb | undefined, leader: Rgb | undefined): Record<string, unknown> => ({ ...(text ? { textColor: text } : {}), ...(leader ? { leaderLineColor: leader } : {}) });
  const nonConcerned = use(context, "non concerned", "textColor and leaderLineColor of an unidentified track and of the last style variant");
  variants.push({ description: "EuroScope: an unidentified track's items and leader line are all non concerned", applyWhen: ["in", "correlationState", "0 1"], ...colours(nonConcerned, nonConcerned), ...backgrounds });
  const emergency = use(context, "emergency", "textColor and leaderLineColor while squawk is 7700, the style variant ahead of the attention colours");
  if (emergency) variants.push({ description: "EuroScope: squawk 7700 makes every item and the leader line emergency", applyWhen: ["==", "squawk", "7700"], ...colours(emergency, emergency), ...backgrounds });

  // Text: EuroScope's default colouring (0x480d30 mode 0). Leader line: 0x47ebe0.
  const redundantOut = context.choice(COLOUR_KEYS.redundant) === "outgoing-transfer";
  const intruder = context.choice(COLOUR_KEYS.intruder) === "notified" ? "notified" : "non concerned";
  const leaderConcerned = context.choice(COLOUR_KEYS.leaderConcerned);
  const states: [string, string, string][] = [
    ["kUnconcerned", "non concerned", "non concerned"],
    ["kNotified", "notified", leaderConcerned === "non-concerned" || leaderConcerned === "notified-concerned-split" ? "non concerned" : "notified"],
    ["kConcerned", "notified", leaderConcerned === "non-concerned" ? "non concerned" : "notified"],
    ["kIncomingTransfer", "transfer to me initiated", "notified"],
    ["kAssumed", "assumed", "assumed"],
    ["kOutgoingTransfer", redundantOut ? "redundant" : "assumed", redundantOut ? "redundant" : "assumed"],
    ["kRedundant", "redundant", "redundant"],
    ["kIntruder", intruder, intruder],
  ];
  const groups: { states: string[]; text?: Rgb; leader?: Rgb }[] = [];
  for (const [state, textName, leaderName] of states) {
    // A symbology with no redundant colour leaves kRedundant to the catch-all, as it leaves any uncoloured state.
    if (state === "kRedundant" && !context.symbology.datablock.has("redundant")) continue;
    const text = use(context, textName, `textColor of the style variant for ${state}`);
    const leader = use(context, leaderName, `leaderLineColor of the style variant for ${state}`);
    const group = groups.find((candidate) => sameColour(candidate.text, text) && sameColour(candidate.leader, leader));
    if (group) group.states.push(state);
    else groups.push({ states: [state], text, leader });
  }
  const attentionVariants = (applyWhen: Condition | undefined, description: string, extra: Record<string, unknown>) =>
    groups.map((group) => ({
      description: `${description}: ${group.states.join(", ")}`,
      ...(applyWhen ? { applyWhen } : {}),
      applyToAttentionStates: group.states,
      ...colours(group.text, group.leader),
      ...backgrounds,
      ...extra,
    }));

  if (settings.useArrDepTagBgColor) {
    const picked = context.choice(COLOUR_KEYS.arrDepBackground);
    if (picked === "my-airports" || picked === "station") {
      const [arrival, departure] = picked === "my-airports" ? ["isMyArrival", "isMyDeparture"] : ["isArrival", "isDeparture"];
      const arrivalBackground = use(context, "arrival background", `backgroundColor of the style variants for ${arrival}`);
      if (arrivalBackground) variants.push(...attentionVariants(["==", arrival, "1"], "EuroScope: an arrival's tag background", { backgroundColor: arrivalBackground }));
      const departureBackground = use(context, "departure background", `backgroundColor of the style variants for ${departure}`);
      if (departureBackground) variants.push(...attentionVariants(["==", departure, "1"], "EuroScope: a departure's tag background", { backgroundColor: departureBackground }));
    }
  }
  variants.push(...attentionVariants(undefined, "EuroScope: the attention-state colours", {}));
  variants.push({ description: "EuroScope: any other state, non concerned", ...colours(nonConcerned, nonConcerned), ...backgrounds });
  return variants;
}

const sameColour = (a: Rgb | undefined, b: Rgb | undefined): boolean => (a === undefined || b === undefined ? a === b : sameRgb(a, b));

const STYLE_NAMES = ["solid", "dash", "dot", "dash-dot", "dash-dot-dot"];

// One line per Datablock entry: its colour and what it became, or why it is not carried.
export function datablockReport(context: ColourContext): string[] {
  const { symbology, settings } = context;
  const notLabel: Record<string, string> = {
    "active item background": settings.transparentDetailedTagSelectedItemBackground
      ? `not used: ${settingLine(settings, "transparentDetailedTagSelectedItemBackground")}, and NeoRadar has no per-item hover highlight`
      : `not carried: NeoRadar has no per-item hover highlight (${settingLine(settings, "transparentDetailedTagSelectedItemBackground")})`,
    "AC list background": `not a label setting: an aircraft list's style in lists.yaml (${settingLine(settings, "transparentAcListBackground")})`,
    "AC list selected background": `not a label setting: an aircraft list's style in lists.yaml (${settingLine(settings, "transparentAcListSelectedBackground")})`,
    "dimmed at conflict detection": "not a label setting: the conflict detection display",
    "SCTA warning rectangle": "not a label setting: STCA visuals belong to the mapstyle or policy",
    "SCTA CFL used warning rectangle": "not a label setting: STCA visuals belong to the mapstyle or policy",
    "SCTA warning leader": "not a label setting: STCA visuals belong to the mapstyle or policy",
    "SCTA CFL used warning leader": "not a label setting: STCA visuals belong to the mapstyle or policy",
  };
  const lines: string[] = [];
  for (const entry of symbology.datablock.values()) {
    const uses = context.uses.get(entry.name);
    const became = uses && uses.size > 0 ? [...uses].join("; ") : notLabel[entry.name] ?? unusedWhy(entry, settings);
    lines.push(`Datablock:${entry.name} (line ${entry.line}) rgb(${entry.rgb.join(", ")}): ${became}. ${extras(entry)}`);
  }
  return lines;
}

function unusedWhy(entry: DatablockColour, settings: EsSettings): string {
  if (entry.name === "detailed background") return `not used: ${settingLine(settings, "transparentDetailedTagBackground")}`;
  if (entry.name === "arrival background" || entry.name === "departure background") return `not used: ${settingLine(settings, "useArrDepTagBgColor")}`;
  if (entry.name.startsWith("ongoing ")) return "not used: no drawn item is coordination coloured, or the coordination colours were left out";
  return "used by no item the draft draws";
}

const extras = (entry: DatablockColour): string =>
  `Size ${entry.size} not carried (EuroScope's own unit, with no known conversion to a fontSize); line weight ${entry.lineWeight}, line style ${STYLE_NAMES[entry.lineStyle] ?? entry.lineStyle} and text alignment ${entry.textAlign} are not label settings`;
