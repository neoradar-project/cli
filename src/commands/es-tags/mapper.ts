import { NearAction, NearItem, RankedAction, RankedItem, rankActionCandidates, rankItemCandidates, renderLabel, semanticTags } from "./rank";
import {
  EUROSCOPE,
  TagItemRender,
  findTable,
  functionEntry,
  functionMapping,
  isCatalogKey,
  itemEntry,
  itemMapping,
  LABEL_CLICK_ACTIONS,
  providerOf,
  tableKey,
} from "./tables";
import { SLOTS_BY_TYPE, TAG_TYPES, TagFamily, TagItemLine, TagSlot, TaggingLevel } from "./tags-file";

export const LABELS_SCHEMA_URL = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/systems/labels.schema.json";

type Condition = unknown[];

// ---------------------------------------------------------------------------------------------------------------
// Decisions: one per question key, the name it was asked about kept so a renamed table entry is asked again.

export type Answer =
  | { use: TagItemRender[] }
  | { text: string }
  | { action: string }
  | { choice: string }
  | { leaveOut: true };

export interface Decision {
  name: string;
  answer: Answer;
}

export type Decisions = Record<string, Decision>;

// ---------------------------------------------------------------------------------------------------------------
// Questions

export type QuestionKind = "item" | "function" | "tagType" | "level" | "option";

export interface Choice {
  id: string;
  label: string;
  differs: string;
}

export interface Question {
  key: string;
  kind: QuestionKind;
  name: string;
  shows: string;
  where: string[];
  items?: RankedItem[];
  actions?: RankedAction[];
  choices?: Choice[];
}

const MODE_S: Condition = ["AND", [[">=", "radarCoverage", "4"], ["in", "surveillanceCapability", "3 4"]]];
const FILED_MODE_S: Condition = ["in", "surveillanceCapability", "3 4"];
const CORRELATED: Condition = ["in", "correlationState", "2 3"];

// The five radar types are EuroScope's decision tree in catalog keys; 5 to 7 are asked.
const EXACT_TYPE_SELECTORS: Record<number, Condition> = {
  0: ["==", "correlationState", "0"],
  1: ["AND", [["==", "correlationState", "1"], ["NOT", [MODE_S]]]],
  2: ["AND", [["==", "correlationState", "1"], MODE_S]],
  3: ["AND", [CORRELATED, ["NOT", [FILED_MODE_S]]]],
  4: ["AND", [CORRELATED, FILED_MODE_S]],
};

const UNCORRELATED_TYPES = [0, 1, 2];

interface TypeChoice extends Choice {
  section: "airborne" | "ground";
  applyWhen?: Condition;
}

const TYPE_CHOICES: Record<number, TypeChoice[]> = {
  5: [
    { id: "coasting", label: "airborne, correlationState 3 (coasting)", section: "airborne", applyWhen: ["==", "correlationState", "3"], differs: "a correlated track whose position is older than the coasting window; EuroScope's flight plan track is a plan dead-reckoned with no radar target at all, which NeoRadar never draws" },
    { id: "leave-out", label: "leave out", section: "airborne", differs: "coasting tracks take the correlated tags" },
  ],
  6: [
    { id: "ground", label: "the ground section, every aircraft on the ground", section: "ground", differs: "EuroScope picks its ground types by the screen's mode, not by whether the aircraft is on the ground" },
    { id: "leave-out", label: "leave out", section: "ground", differs: "aircraft on the ground take the airborne tags, as on a EuroScope radar screen" },
  ],
  7: [
    { id: "ground-no-coverage", label: "the ground section, aircraft on the ground out of radar coverage (isInCoverage 0)", section: "ground", applyWhen: ["==", "isInCoverage", "0"], differs: "EuroScope picks it by a screen with no radar, not per aircraft" },
    { id: "leave-out", label: "leave out", section: "ground", differs: "aircraft on the ground take the Ground S mode tags if kept, else the airborne ones" },
  ],
};

const UNCONCERNED_SIDE = ["kUnconcerned", "kNotified", "kIntruder", "kConcerned"];
const ASSUMED_SIDE = ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer"];
const CONCERNED = ["kNotified", "kIncomingTransfer", "kAssumed", "kOutgoingTransfer", "kIntruder", "kConcerned"];

interface LevelChoice extends Choice {
  untagged?: string[] | "all";
  tagged?: string[] | "all";
}

const LEVEL_CHOICES: LevelChoice[] = [
  { id: "handoff-and-assumed", label: "Tagged while a handoff is in progress or assumed (kIncomingTransfer, kAssumed, kOutgoingTransfer); Untagged otherwise", untagged: UNCONCERNED_SIDE, tagged: ASSUMED_SIDE, differs: "EuroScope's defaults force Tagged exactly then, but its level is per aircraft and a double click tags any other flight up or down; NeoRadar has no per-aircraft level" },
  { id: "concerned", label: "Tagged for the six concerned states; Untagged for kUnconcerned", untagged: ["kUnconcerned"], tagged: CONCERNED, differs: "notified, intruder and concerned flights are Tagged where EuroScope leaves them at the level the controller chose" },
  { id: "untagged-only", label: "Untagged for every state; Tagged left out", untagged: "all", differs: "the Tagged rows are never shown" },
  { id: "tagged-only", label: "Tagged for every state; Untagged left out", tagged: "all", differs: "the Untagged rows are never shown" },
];

const HIDDEN_CHOICES: Choice[] = [
  { id: "leave-out", label: "leave them out of the Untagged and Tagged rows (the Detailed rows keep them)", differs: "EuroScope shows one for one aircraft after a Toggle item display click; NeoRadar cannot" },
  { id: "toggle-group", label: "keep them, in the toggle group HIDDEN", differs: "the view's tagTogglesMenu hides or shows them for every aircraft on that view, and they start shown" },
  { id: "always", label: "keep them, always shown", differs: "shown from the start, for every aircraft" },
];

export const HIDDEN_TOGGLE_GROUP = "HIDDEN";
const HIDDEN_KEY = "option|default-hidden";
const LEVEL_KEY = "level|untagged-tagged";

const isLineBreak = (item: TagItemLine): boolean => item.itemPlugin === "" && item.itemId === 0;
const isLineBreakIfNotEmpty = (item: TagItemLine): boolean => item.itemPlugin === "" && item.itemId === 33;

export const itemKey = (provider: string, id: number): string => `item|${tableKey(provider, id)}`;
export const functionKey = (provider: string, id: number): string => `function|${tableKey(provider, id)}`;

function itemName(provider: string, id: number): string {
  const entry = itemEntry(provider, id);
  if (entry) return `${provider === EUROSCOPE ? "EuroScope" : provider} item ${id}: ${entry.name}`;
  return findTable(provider) ? `${provider} item ${id} (not in the ${provider} table)` : `${provider} item ${id} (no table for this plugin)`;
}

function functionName(provider: string, id: number): string {
  const entry = functionEntry(provider, id);
  if (entry) return `${provider === EUROSCOPE ? "EuroScope" : provider} function ${id}: ${entry.name}`;
  return findTable(provider) ? `${provider} function ${id} (not in the ${provider} table)` : `${provider} function ${id} (no table for this plugin)`;
}

function itemShows(provider: string, id: number): string {
  const row = itemMapping(provider, id);
  if ((row.kind === "near" || row.kind === "none") && row.shows) return row.shows;
  return itemEntry(provider, id)?.shows ?? itemEntry(provider, id)?.name ?? "not known";
}

function functionDoes(provider: string, id: number): string {
  const row = functionMapping(provider, id);
  if ((row.kind === "near" || row.kind === "none") && row.does) return row.does;
  return functionEntry(provider, id)?.does ?? functionEntry(provider, id)?.name ?? "not known";
}

function slotWhere(family: TagFamily, slot: TagSlot, row: number): string {
  return `${family.name}, ${TAG_TYPES[slot.tagType]}, ${slot.level}, row ${row}`;
}

// The slots a conversion uses: never an uncorrelated type's Tagged level, which EuroScope never shows.
function usedSlots(family: TagFamily): TagSlot[] {
  return family.slots.filter((slot) => !(UNCORRELATED_TYPES.includes(slot.tagType) && slot.level === "tagged"));
}

// Every question the family raises, each once with every place it was met.
export function planQuestions(family: TagFamily): Question[] {
  const questions = new Map<string, Question>();
  const meet = (question: Omit<Question, "where">, where: string): void => {
    const existing = questions.get(question.key);
    if (existing) {
      if (!existing.where.includes(where)) existing.where.push(where);
      return;
    }
    questions.set(question.key, { ...question, where: [where] });
  };

  for (const tagType of [5, 6, 7]) {
    if (!family.slots.some((slot) => slot.tagType === tagType && slot.items.length > 0)) continue;
    meet(
      { key: `tagType|${tagType}`, kind: "tagType", name: `tag type ${tagType}: ${TAG_TYPES[tagType]}`, shows: tagTypeShows(tagType), choices: TYPE_CHOICES[tagType] },
      family.name,
    );
  }
  if (family.slots.some((slot) => !UNCORRELATED_TYPES.includes(slot.tagType) && slot.level !== "detailed")) {
    meet(
      { key: LEVEL_KEY, kind: "level", name: "tagging levels Untagged and Tagged", shows: "Untagged for aircraft the controller has not tagged up, Tagged once tagged up by a double click or forced by a handoff or an assume; Detailed is the hovered tag", choices: LEVEL_CHOICES },
      family.name,
    );
  }

  for (const slot of usedSlots(family)) {
    // Rows counted as the draft writes them, so a question's row is the row of the draft.
    let row = 1;
    let lineHasItems = false;
    for (const item of slot.items) {
      const where = slotWhere(family, slot, row);
      if (isLineBreak(item)) {
        row++;
        lineHasItems = false;
        continue;
      }
      const hidden = !item.defaultVisible && slot.level !== "detailed";
      if (isLineBreakIfNotEmpty(item)) {
        if (!hidden && lineHasItems) {
          row++;
          lineHasItems = false;
        }
        continue;
      }
      if (!drawsNothing(item)) lineHasItems = true;
      if (hidden && !drawsNothing(item)) {
        meet({ key: HIDDEN_KEY, kind: "option", name: "items hidden by default", shows: "Items EuroScope hides in the Untagged and Tagged levels until a Toggle item display click shows one for one aircraft", choices: HIDDEN_CHOICES }, `${where}: ${itemName(providerOf(item.itemPlugin), item.itemId)}`);
      }
      const itemQuestion = questionForItem(item);
      if (itemQuestion) meet(itemQuestion, where);
      for (const [fn, plugin] of [
        [item.leftFunction, item.leftFunctionPlugin],
        [item.rightFunction, item.rightFunctionPlugin],
      ] as [number, string][]) {
        if (fn === 0) continue;
        const functionQuestion = questionForFunction(providerOf(plugin), fn);
        if (functionQuestion) meet(functionQuestion, `${where}, on ${itemName(providerOf(item.itemPlugin), item.itemId)}`);
      }
    }
  }
  return [...questions.values()];
}

function drawsNothing(item: TagItemLine): boolean {
  const provider = providerOf(item.itemPlugin);
  const row = itemMapping(provider, item.itemId);
  if (row.kind === "exact") return row.render.length === 0;
  return row.kind === "staticText" && item.text === "";
}

function tagTypeShows(tagType: number): string {
  switch (tagType) {
    case 5:
      return "A flight plan EuroScope moves by dead reckoning, with no correlated radar target";
    case 6:
      return "Aircraft on a screen in a ground mode with Mode S radar";
    default:
      return "Aircraft on a screen in the ground mode with no radar at all";
  }
}

function questionForItem(item: TagItemLine): Omit<Question, "where"> | undefined {
  const provider = providerOf(item.itemPlugin);
  const row = itemMapping(provider, item.itemId);
  if (row.kind === "lineBreak" || row.kind === "lineBreakIfNotEmpty" || row.kind === "staticText" || row.kind === "exact") return undefined;
  const name = itemName(provider, item.itemId);
  const shows = itemShows(provider, item.itemId);
  const near: NearItem[] = row.kind === "near" ? row.candidates : [];
  return {
    key: itemKey(provider, item.itemId),
    kind: "item",
    name,
    shows,
    items: rankItemCandidates(tagsOf(itemEntry(provider, item.itemId)?.name, shows), near),
  };
}

function questionForFunction(provider: string, id: number): Omit<Question, "where"> | undefined {
  const row = functionMapping(provider, id);
  if (row.kind === "exact") return undefined;
  const does = functionDoes(provider, id);
  const near: NearAction[] = row.kind === "near" ? row.candidates : [];
  return {
    key: functionKey(provider, id),
    kind: "function",
    name: functionName(provider, id),
    shows: does,
    actions: rankActionCandidates(tagsOf(functionEntry(provider, id)?.name, does), near),
  };
}

// The name says what an item shows more cleanly than its description, which is read only when the name says nothing.
function tagsOf(name: string | undefined, description: string): string[] {
  const fromName = semanticTags(name ?? "");
  return fromName.length > 0 ? fromName : semanticTags(description);
}

// A decision answers a question when it was given for the same name and in a form the question takes.
export function answers(question: Question, decision: Decision | undefined): boolean {
  if (!decision || decision.name !== question.name) return false;
  const answer = decision.answer;
  if ("leaveOut" in answer) return question.kind === "item" || question.kind === "function";
  if ("use" in answer) return question.kind === "item" && answer.use.every((item) => item.itemName === "text" || isCatalogKey(item.itemName));
  if ("text" in answer) return question.kind === "item";
  if ("action" in answer) return question.kind === "function" && LABEL_CLICK_ACTIONS.includes(answer.action);
  return (question.choices ?? []).some((choice) => choice.id === answer.choice);
}

export const openQuestions = (questions: Question[], decisions: Decisions): Question[] => questions.filter((question) => !answers(question, decisions[question.key]));

// ---------------------------------------------------------------------------------------------------------------
// Building the labels.json draft

export interface ReportLine {
  section: "decision" | "not carried" | "note";
  text: string;
}

export interface Conversion {
  labels: Record<string, unknown>;
  report: ReportLine[];
}

interface Variant {
  description: string;
  detailed?: boolean;
  applyWhen?: Condition;
  applyToAttentionStates?: string[];
  rows: TagItemRender[][];
}

export function convertFamily(family: TagFamily, questions: Question[], decisions: Decisions): Conversion {
  const open = openQuestions(questions, decisions);
  if (open.length > 0) throw new Error(`${open.length} question(s) are not decided: ${open.map((question) => question.key).join(", ")}`);
  const report: ReportLine[] = [];
  const decided = new Map(questions.map((question) => [question.key, decisions[question.key]]));
  for (const question of questions) {
    report.push({ section: "decision", text: `${question.name}: ${describeAnswer(question, decided.get(question.key)!)} (decisions file)` });
  }

  const levelChoice = LEVEL_CHOICES.find((choice) => choice.id === choiceOf(decided.get(LEVEL_KEY)));
  const hiddenChoice = choiceOf(decided.get(HIDDEN_KEY)) ?? "leave-out";
  const context: BuildContext = { family, decided, hiddenChoice, report, exactSeen: new Set() };

  const variantsOf = (tagType: number, applyWhen: Condition | undefined): Variant[] => {
    const variants: Variant[] = [];
    for (const level of ["detailed", "tagged", "untagged"] as TaggingLevel[]) {
      const slotNumber = SLOTS_BY_TYPE[tagType][["untagged", "tagged", "detailed"].indexOf(level)];
      const slot = family.slots.find((candidate) => candidate.slot === slotNumber);
      const label = `${TAG_TYPES[tagType]}, ${level} (slot ${slotNumber})`;
      if (!slot) {
        report.push({ section: "not carried", text: `${family.name}: ${label} is not in the family` });
        continue;
      }
      let states: string[] | undefined;
      if (level !== "detailed" && !UNCORRELATED_TYPES.includes(tagType)) {
        const side = level === "untagged" ? levelChoice?.untagged : levelChoice?.tagged;
        if (side === undefined) {
          report.push({ section: "not carried", text: `${family.name}: ${label} left out by the tagging level decision` });
          continue;
        }
        states = side === "all" ? undefined : side;
      }
      if (level === "tagged" && UNCORRELATED_TYPES.includes(tagType)) {
        report.push({ section: "not carried", text: `${family.name}: ${label} is never shown, because EuroScope cannot tag an unidentified track up` });
        continue;
      }
      const variant: Variant = { description: `${family.name}: ${label}`, rows: [] };
      if (level === "detailed") variant.detailed = true;
      if (applyWhen) variant.applyWhen = applyWhen;
      if (states) variant.applyToAttentionStates = states;
      const { rows: _placeholder, ...selectors } = variant;
      variants.push({ ...selectors, rows: buildRows(context, slot) });
    }
    return variants;
  };

  const airborne: Variant[] = [];
  const ground: Variant[] = [];
  const typeChoice = (tagType: number): TypeChoice | undefined =>
    TYPE_CHOICES[tagType].find((choice) => choice.id === choiceOf(decided.get(`tagType|${tagType}`)));
  const typeHasItems = (tagType: number): boolean => family.slots.some((slot) => slot.tagType === tagType && slot.items.length > 0);

  for (const tagType of [5, 0, 1, 2, 3, 4]) {
    if (tagType === 5) {
      const choice = typeChoice(5);
      if (!typeHasItems(5)) continue;
      if (!choice || choice.id === "leave-out") {
        report.push({ section: "not carried", text: `${family.name}: ${TAG_TYPES[5]} left out` });
        continue;
      }
      airborne.push(...variantsOf(5, choice.applyWhen));
      continue;
    }
    airborne.push(...variantsOf(tagType, EXACT_TYPE_SELECTORS[tagType]));
  }
  for (const tagType of [7, 6]) {
    if (!typeHasItems(tagType)) continue;
    const choice = typeChoice(tagType);
    if (!choice || choice.id === "leave-out") {
      report.push({ section: "not carried", text: `${family.name}: ${TAG_TYPES[tagType]} left out; aircraft on the ground take the airborne tags` });
      continue;
    }
    ground.push(...variantsOf(tagType, choice.applyWhen));
  }

  for (const [tagType, selector] of Object.entries(EXACT_TYPE_SELECTORS)) {
    report.push({ section: "decision", text: `tag type ${tagType}: ${TAG_TYPES[Number(tagType)]}: applyWhen ${JSON.stringify(selector)} (exact table)` });
  }
  report.push({ section: "decision", text: "tagging level Detailed: detailed: true, the hovered tag (exact table)" });
  report.push({ section: "note", text: "No variant names applyToFilterStates, so traffic outside the profile's altitude filters draws no tag, as EuroScope draws no filtered target" });

  const labels = {
    $schema: LABELS_SCHEMA_URL,
    ground: { labels: [...ground, ...airborne.map((variant) => ({ ...variant }))] },
    airborne: { labels: airborne },
  };
  return { labels, report: dedupe(report) };
}

const choiceOf = (decision: Decision | undefined): string | undefined => (decision && "choice" in decision.answer ? decision.answer.choice : undefined);

function describeAnswer(question: Question, decision: Decision): string {
  const answer = decision.answer;
  if ("leaveOut" in answer) return "left out";
  if ("use" in answer) return renderLabel(answer.use);
  if ("text" in answer) return `static text ${JSON.stringify(answer.text)}`;
  if ("action" in answer) return answer.action;
  return (question.choices ?? []).find((choice) => choice.id === answer.choice)?.label ?? answer.choice;
}

interface BuildContext {
  family: TagFamily;
  decided: Map<string, Decision>;
  hiddenChoice: string;
  report: ReportLine[];
  exactSeen: Set<string>;
}

function buildRows(context: BuildContext, slot: TagSlot): TagItemRender[][] {
  const { family, report } = context;
  const rows: TagItemRender[][] = [[]];
  let lineHasItems = false;
  let row = 1;
  for (const item of slot.items) {
    const where = slotWhere(family, slot, row);
    const provider = providerOf(item.itemPlugin);
    const hidden = !item.defaultVisible && slot.level !== "detailed";
    if (isLineBreak(item)) {
      if (!lineHasItems) report.push({ section: "not carried", text: `${where}: a Next line on an empty line is a blank line in EuroScope; an empty row collapses in NeoRadar` });
      rows.push([]);
      row++;
      lineHasItems = false;
      continue;
    }
    if (isLineBreakIfNotEmpty(item)) {
      if (hidden) continue;
      if (lineHasItems) {
        rows.push([]);
        row++;
        lineHasItems = false;
      }
      continue;
    }
    if (hidden && context.hiddenChoice === "leave-out" && !drawsNothing(item)) {
      report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} is hidden by default and left out` });
      continue;
    }
    const rendered = renderItem(context, item, where).map((rendered) => ({ ...rendered }));
    if (rendered.length === 0) continue;
    if (item.separatorBefore) rendered[0] = withFirst(rendered[0], "separatorBefore", true);
    const clicks = clickActions(context, item);
    for (let index = 0; index < rendered.length; index++) {
      if (clicks.leftClick) rendered[index].leftClick = clicks.leftClick;
      if (clicks.rightClick) rendered[index].rightClick = clicks.rightClick;
      if (hidden && context.hiddenChoice === "toggle-group") rendered[index].toggleGroup = HIDDEN_TOGGLE_GROUP;
    }
    if (item.minimumPosition > 0) report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} starts at column ${item.minimumPosition} at the earliest; NeoRadar has no minimum position` });
    if (provider === EUROSCOPE && item.colourMode >= 2) report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} is coloured ${colourModeName(item.colourMode)}; a catalog-only labels.json cannot say that, a package rule can` });
    rows[rows.length - 1].push(...rendered);
    lineHasItems = true;
  }
  while (rows.length > 1 && rows[rows.length - 1].length === 0) rows.pop();
  if (rows.length === 1 && rows[0].length === 0) return [];
  return rows;
}

// separatorBefore leads the item's own keys so the draft reads as the client's files do.
function withFirst(item: TagItemRender, key: string, value: unknown): TagItemRender {
  const { itemName: name, ...rest } = item;
  return { itemName: name, [key]: value, ...rest } as TagItemRender;
}

function renderItem(context: BuildContext, item: TagItemLine, where: string): TagItemRender[] {
  const provider = providerOf(item.itemPlugin);
  const row = itemMapping(provider, item.itemId);
  if (row.kind === "staticText") {
    if (item.text === "") return [];
    return [{ itemName: "text", value: item.text }];
  }
  if (row.kind === "exact") {
    const key = itemKey(provider, item.itemId);
    if (!context.exactSeen.has(key)) {
      context.exactSeen.add(key);
      const shown = row.render.length === 0 ? "draws nothing, written as nothing" : renderLabel(row.render);
      context.report.push({ section: "decision", text: `${itemName(provider, item.itemId)}: ${shown} (exact table)${row.note ? `. ${row.note}` : ""}` });
    }
    return row.render.map((rendered) => structuredClone(rendered));
  }
  const decision = context.decided.get(itemKey(provider, item.itemId));
  if (!decision) throw new Error(`${where}: ${itemName(provider, item.itemId)} has no decision`);
  const answer = decision.answer;
  if ("leaveOut" in answer) {
    context.report.push({ section: "not carried", text: `${itemName(provider, item.itemId)}: left out; it shows: ${itemShows(provider, item.itemId)}` });
    return [];
  }
  if ("text" in answer) return [{ itemName: "text", value: answer.text }];
  if ("use" in answer) return answer.use.map((rendered) => structuredClone(rendered));
  throw new Error(`${where}: the decision for ${itemName(provider, item.itemId)} is not an item answer`);
}

function clickActions(context: BuildContext, item: TagItemLine): { leftClick?: string; rightClick?: string } {
  const result: { leftClick?: string; rightClick?: string } = {};
  const pick = (fn: number, plugin: string): string | undefined => {
    if (fn === 0) return undefined;
    const provider = providerOf(plugin);
    const row = functionMapping(provider, fn);
    if (row.kind === "exact") {
      const key = functionKey(provider, fn);
      if (!context.exactSeen.has(key)) {
        context.exactSeen.add(key);
        context.report.push({ section: "decision", text: `${functionName(provider, fn)}: ${row.action} (exact table)` });
      }
      return row.action;
    }
    const decision = context.decided.get(functionKey(provider, fn));
    if (!decision) throw new Error(`${functionName(provider, fn)} has no decision`);
    if ("leaveOut" in decision.answer) {
      context.report.push({ section: "not carried", text: `${functionName(provider, fn)}: left out; it does: ${functionDoes(provider, fn)}` });
      return undefined;
    }
    if ("action" in decision.answer) return decision.answer.action;
    throw new Error(`the decision for ${functionName(provider, fn)} is not a function answer`);
  };
  const left = pick(item.leftFunction, item.leftFunctionPlugin);
  const right = pick(item.rightFunction, item.rightFunctionPlugin);
  if (left) result.leftClick = left;
  if (right) result.rightClick = right;
  return result;
}

function colourModeName(mode: number): string {
  if (mode === 2) return "by even or odd level";
  if (mode === 9) return "by arrival or departure";
  if (mode >= 3 && mode <= 8) return `in user colour ${mode - 2}`;
  return `in colour mode ${mode}`;
}

function dedupe(lines: ReportLine[]): ReportLine[] {
  const seen = new Set<string>();
  return lines.filter((line) => {
    const key = `${line.section}|${line.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Text

export function formatQuestion(question: Question, index: number, total: number): string {
  const lines = [`[${index}/${total}] ${question.name}`, `  Shows: ${question.shows}`];
  const shownWhere = question.where.slice(0, 4);
  lines.push(`  Where: ${shownWhere.join("; ")}${question.where.length > shownWhere.length ? `; and ${question.where.length - shownWhere.length} more` : ""}`);
  optionsOf(question).forEach((option, offset) => lines.push(`  ${offset + 1}) ${option.label}: ${option.differs}`));
  if (question.kind === "item" || question.kind === "function") lines.push("  0) leave out");
  if (question.kind === "item") lines.push('  Or type a catalog item name, or text:"..." for static text.');
  if (question.kind === "function") lines.push("  Or type a click action name.");
  return lines.join("\n");
}

export function optionsOf(question: Question): { label: string; differs: string }[] {
  if (question.items) return question.items;
  if (question.actions) return question.actions;
  return question.choices ?? [];
}

export function formatQuestionsMarkdown(family: TagFamily, questions: Question[]): string {
  const lines = [
    `# ${family.name}: open questions`,
    "",
    `${questions.length} question(s) need an answer before the draft can be written. Run \`neoradar-cli convert-tags <Tags.txt> --family "${family.name}"\` in a terminal, without --yes, to be asked each one with these candidates; the answers go to the decisions file, so a rerun asks only what is new.`,
    "",
  ];
  questions.forEach((question, index) => {
    lines.push(`## ${index + 1}. ${question.name}`, "", `Key: \`${question.key}\``, "", `Shows: ${question.shows}`, "", "Where:", "");
    question.where.forEach((where) => lines.push(`- ${where}`));
    lines.push("", "Candidates:", "");
    optionsOf(question).forEach((option, offset) => lines.push(`${offset + 1}. \`${option.label}\`: ${option.differs}`));
    if (question.kind === "item" || question.kind === "function") lines.push("0. leave out");
    lines.push("");
  });
  return lines.join("\n");
}

export function formatReportMarkdown(family: TagFamily, conversion: Conversion, sourceFile: string): string {
  const lines = [`# ${family.name}: EuroScope tags to labels.json`, "", `Source: ${sourceFile}, TAGFAMILY ${family.name} (line ${family.line}).`, ""];
  const sections: [ReportLine["section"], string][] = [
    ["decision", "Decisions"],
    ["not carried", "Not carried"],
    ["note", "Notes"],
  ];
  for (const [section, title] of sections) {
    const entries = conversion.report.filter((line) => line.section === section);
    lines.push(`## ${title} (${entries.length})`, "");
    entries.forEach((line) => lines.push(`- ${line.text}`));
    lines.push("");
  }
  return lines.join("\n");
}
