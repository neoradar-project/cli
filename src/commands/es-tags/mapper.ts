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
import { COLOUR_KEYS, ColourContext, DrawnItem, colourQuestions, colourRendered, colourStyleVariants, datablockReport, newColourContext } from "./colours";
import { hoistStyleDefaults } from "./style-defaults";
import { LEVEL_SETTINGS, Structure, UNIDENTIFIED_TYPES, defaultStructure, levelStates, settingLines, typesLeftOut, usedTypes } from "./structure";
import { SLOTS_BY_TYPE, TAG_TYPES, TagFamily, TagItemLine, TagSlot, TaggingLevel } from "./tags-file";

type Condition = unknown[];

// ---------------------------------------------------------------------------------------------------------------
// Decisions: one per question key, the name it was asked about kept so a renamed table entry is asked again.

export type Answer =
  | { use: TagItemRender[] }
  | { text: string }
  | { action: string }
  // Only an older file's tag type, level or option answer, which is ignored.
  | { choice: string }
  | { leaveOut: true };

export interface Decision {
  name: string;
  answer: Answer;
}

export type Decisions = Record<string, Decision>;

// ---------------------------------------------------------------------------------------------------------------
// Questions

// screen: which of a profile's screens (ASRs) to convert; colour: a symbology colour with no exact equivalent.
export type QuestionKind = "item" | "function" | "screen" | "colour";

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

// Keys an older decisions file may hold for tag types, tagging levels and options, which are no longer asked.
const STRUCTURAL_KEY = /^(tagType|level|option)\|/;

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

const LEVEL_INDEX: Record<TaggingLevel, number> = { untagged: 0, tagged: 1, detailed: 2 };

// The slots the fixed rule draws: a level never shown (an empty state list) is not drawn.
function usedSlots(family: TagFamily, structure: Structure): TagSlot[] {
  const slots: TagSlot[] = [];
  for (const { tagType } of usedTypes()) {
    const states = levelStates(tagType, structure.settings);
    for (const level of ["untagged", "tagged", "detailed"] as TaggingLevel[]) {
      if (states[level]?.length === 0) continue;
      const slot = family.slots.find((candidate) => candidate.slot === SLOTS_BY_TYPE[tagType][LEVEL_INDEX[level]]);
      if (slot) slots.push(slot);
    }
  }
  return slots;
}

// Every item and click function the drawn slots hold with no exact mapping, each once with every place it was met.
export function planQuestions(family: TagFamily, structure: Structure = defaultStructure()): Question[] {
  const questions = new Map<string, Question>();
  const meet = (question: Omit<Question, "where">, where: string): void => {
    const existing = questions.get(question.key);
    if (existing) {
      if (!existing.where.includes(where)) existing.where.push(where);
      return;
    }
    questions.set(question.key, { ...question, where: [where] });
  };

  const drawn: DrawnItem[] = [];
  for (const slot of usedSlots(family, structure)) {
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
      // A default-hidden item is left out of the Untagged and Tagged rows, so it raises no question there.
      if (hidden) continue;
      if (!drawsNothing(item)) lineHasItems = true;
      drawn.push({ item, slot, where: `${where}: ${itemName(providerOf(item.itemPlugin), item.itemId)}` });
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
  if (structure.symbology) {
    for (const question of colourQuestions(structure.symbology, structure.settings, drawn)) questions.set(question.key, { ...question, kind: "colour" });
  }
  return [...questions.values()];
}

function drawsNothing(item: TagItemLine): boolean {
  const provider = providerOf(item.itemPlugin);
  const row = itemMapping(provider, item.itemId);
  if (row.kind === "exact") return row.render.length === 0;
  return row.kind === "staticText" && item.text === "";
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
  section: "decision" | "not carried" | "note" | "symbology";
  text: string;
}

export interface Conversion {
  // The airborne section of labels.json: the converter writes nothing else.
  section: { labels: unknown[]; styleDefaults?: Record<string, unknown>; styleVariants?: unknown[] };
  report: ReportLine[];
}

interface Variant {
  description: string;
  detailed?: boolean;
  applyWhen?: Condition;
  applyToAttentionStates?: string[];
  rows: TagItemRender[][];
}

export function convertFamily(family: TagFamily, questions: Question[], decisions: Decisions, structure: Structure = defaultStructure()): Conversion {
  const open = openQuestions(questions, decisions);
  if (open.length > 0) throw new Error(`${open.length} question(s) are not decided: ${open.map((question) => question.key).join(", ")}`);
  const report: ReportLine[] = [];
  const decided = new Map(questions.map((question) => [question.key, decisions[question.key]]));
  for (const question of questions) {
    report.push({ section: "decision", text: `${question.name}: ${describeAnswer(decided.get(question.key)!)} (decisions file)` });
  }
  const colours = structure.symbology
    ? newColourContext(structure.symbology, structure.settings, (key) => {
        const answer = decided.get(key)?.answer;
        return answer && "choice" in answer ? answer.choice : undefined;
      })
    : undefined;
  const context: BuildContext = { family, decided, report, exactSeen: new Set(), colours };

  const variants: Variant[] = [];
  for (const { tagType, applyWhen } of usedTypes()) {
    const states = levelStates(tagType, structure.settings);
    for (const level of ["detailed", "tagged", "untagged"] as TaggingLevel[]) {
      const slotNumber = SLOTS_BY_TYPE[tagType][LEVEL_INDEX[level]];
      const label = `${TAG_TYPES[tagType]}, ${level} (slot ${slotNumber})`;
      const served = states[level];
      if (served?.length === 0) {
        report.push({ section: "not carried", text: `${family.name}: ${label} is never shown: ${neverShownWhy(tagType, level)}` });
        continue;
      }
      const slot = family.slots.find((candidate) => candidate.slot === slotNumber);
      if (!slot) {
        report.push({ section: "not carried", text: `${family.name}: ${label} is not in the family` });
        continue;
      }
      const selectors: Omit<Variant, "rows"> = { description: `${family.name}: ${label}` };
      if (level === "detailed") selectors.detailed = true;
      selectors.applyWhen = applyWhen;
      if (served) selectors.applyToAttentionStates = served;
      variants.push({ ...selectors, rows: buildRows(context, slot) });
    }
  }

  for (const { tagTypes, why } of typesLeftOut()) {
    const present = tagTypes.filter((tagType) => family.slots.some((slot) => slot.tagType === tagType && slot.items.length > 0));
    if (present.length > 0) report.push({ section: "not carried", text: `${family.name}: ${present.map((tagType) => TAG_TYPES[tagType]).join(" and ")} left out: ${why}` });
  }
  for (const { tagType, applyWhen } of usedTypes()) {
    report.push({ section: "decision", text: `tag type ${tagType}: ${TAG_TYPES[tagType]}: applyWhen ${JSON.stringify(applyWhen)} (fixed rule)` });
  }
  const sample = levelStates(3, structure.settings);
  report.push({ section: "decision", text: `tagging level Untagged: ${statesText(sample.untagged)}; an unidentified track's Untagged rows serve every state (fixed rule)` });
  report.push({ section: "decision", text: `tagging level Tagged: ${statesText(sample.tagged)} (fixed rule)` });
  report.push({ section: "decision", text: `tagging level Detailed: detailed: true, the hovered tag, for ${statesText(sample.detailed)} (fixed rule)` });
  for (const line of settingLines(structure.settings, LEVEL_SETTINGS)) report.push({ section: "note", text: `EuroScope option ${line}` });
  report.push({ section: "note", text: "An assumed flight is Tagged whatever m_AllowAssumedACTagDown says, because EuroScope tags a flight up when it is assumed" });
  report.push({ section: "note", text: "m_AllowConcernedACTagDown 0 moves kNotified and kConcerned to Tagged (EuroScope's states 1 and 2); kIntruder stays Untagged, as EuroScope has no such state to force, and kRedundant (a flight handed off and accepted) is never moved: it is not one of those states" });
  report.push({ section: "note", text: "No variant names applyToFilterStates, so traffic outside the profile's altitude filters draws no tag, as EuroScope draws no filtered target" });
  const ignored = Object.keys(decisions).filter((key) => STRUCTURAL_KEY.test(key)).sort();
  if (ignored.length > 0) {
    report.push({ section: "note", text: `The decisions file's answers for ${ignored.join(", ")} are ignored: tag types, tagging levels and default-hidden items follow the fixed rule` });
  }

  const section: Conversion["section"] = { labels: variants };
  if (colours) {
    const { styleDefaults, styleVariants } = hoistStyleDefaults(colourStyleVariants(colours));
    if (Object.keys(styleDefaults).length > 0) section.styleDefaults = styleDefaults;
    section.styleVariants = styleVariants;
    reportSymbology(colours, report);
  }
  return { section, report: dedupe(report) };
}

function reportSymbology(colours: ColourContext, report: ReportLine[]): void {
  for (const line of datablockReport(colours)) report.push({ section: "symbology", text: line });
  const others = [...colours.symbology.otherSections.entries()].map(([name, count]) => `${name} (${count})`).join(", ");
  if (others) report.push({ section: "symbology", text: `The other sections of ${colours.symbology.file} are not label settings and are not read: ${others}` });
  report.push({ section: "not carried", text: "Leader line: EuroScope aims it at the centre of the tag's primary item and draws none while that item shows nothing; NeoRadar aims at the tag's centre, stops at the tag's edge and draws it whenever the style variant has a leaderLineColor, and has no primary item" });
  report.push({ section: "not carried", text: "Leader line: EuroScope's pen takes the colour entry's line weight and style; NeoRadar's leader has a colour and no width or dash setting" });
  report.push({ section: "not carried", text: "Leader line and items: while EuroScope's conflict detection tool runs, a tag it does not involve is drawn in the dimmed at conflict detection colour; NeoRadar has no such tool" });
  const s = colours.settings;
  const lines = settingLines(s, ["doNotUseAcceptedColor", "doNotUseRefusedColor", "transparentTagBackground", "transparentDetailedTagBackground", "transparentDetailedTagSelectedItemBackground", "useArrDepTagBgColor", "transparentAcListBackground", "transparentAcListSelectedBackground"]);
  for (const line of lines) report.push({ section: "symbology", text: `EuroScope option ${line}` });
  report.push({ section: "symbology", text: `Untagged and Tagged tags: ${s.transparentTagBackground ? "no backgroundColor, so no background (transparent tag background)" : "a background, as the tag background question decided"}. The hovered tag: ${s.transparentDetailedTagBackground ? "no detailedBackgroundColor, so none" : "detailedBackgroundColor, the detailed background colour"}` });
}

function neverShownWhy(tagType: number, level: TaggingLevel): string {
  if (UNIDENTIFIED_TYPES.includes(tagType) && level === "tagged") return "EuroScope cannot tag an unidentified track up";
  if (level === "detailed") return "an unidentified track is only ever Untagged and m_ShowDetailedOverUntagged is 0";
  return "m_AllowCorrelatedTAGDown is 0, so every correlated flight is Tagged";
}

const statesText = (states: string[] | undefined): string => (states === undefined ? "every attention state" : states.join(", "));

function describeAnswer(decision: Decision): string {
  const answer = decision.answer;
  if ("leaveOut" in answer) return "left out";
  if ("use" in answer) return renderLabel(answer.use);
  if ("text" in answer) return `static text ${JSON.stringify(answer.text)}`;
  if ("action" in answer) return answer.action;
  return JSON.stringify(answer);
}

interface BuildContext {
  family: TagFamily;
  decided: Map<string, Decision>;
  report: ReportLine[];
  exactSeen: Set<string>;
  colours?: ColourContext;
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
    // EuroScope shows a default-hidden item at these levels only after a Toggle item display click on that aircraft.
    if (hidden) {
      if (!drawsNothing(item)) report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} is hidden by default and left out` });
      continue;
    }
    const rendered = renderItem(context, item, where).map((rendered) => ({ ...rendered }));
    if (rendered.length === 0) continue;
    if (item.separatorBefore) rendered[0] = withFirst(rendered[0], "separatorBefore", true);
    const clicks = clickActions(context, item);
    for (let index = 0; index < rendered.length; index++) {
      if (clicks.leftClick) rendered[index].leftClick = clicks.leftClick;
      if (clicks.rightClick) rendered[index].rightClick = clicks.rightClick;
    }
    const coloured = context.colours ? colourRendered(context.colours, item, slot, rendered, `${where}: ${itemName(provider, item.itemId)}`) : rendered;
    rendered.splice(0, rendered.length, ...coloured);
    if (context.colours && provider !== EUROSCOPE) report.push({ section: "symbology", text: `${itemName(provider, item.itemId)} is a plugin item: it takes the attention-state colours, as EuroScope gives a plugin item; the plugin's own colouring is not converted` });
    if (context.colours && provider === EUROSCOPE && item.colourMode === 1 && !UNIDENTIFIED_TYPES.includes(slot.tagType)) report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} is coloured by EuroScope's second attention mode (a handoff to me in notified, a handoff from me in assumed, an early notified flight in non concerned); the draft colours it by the style variant` });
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
  return question.items ?? question.actions ?? question.choices ?? [];
}

export function formatQuestionsMarkdown(family: { name: string }, questions: Question[]): string {
  const lines = [
    `# ${family.name}: open questions`,
    "",
    `${questions.length} question(s) need an answer before the draft can be written. Run the same \`neoradar-cli convert-tags\` command in a terminal, without --yes, to be asked each one with these candidates; the answers go to the decisions file, so a rerun asks only what is new.`,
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
    ["symbology", "Symbology"],
    ["note", "Notes"],
  ];
  for (const [section, title] of sections) {
    const entries = conversion.report.filter((line) => line.section === section);
    if (section === "symbology" && entries.length === 0) continue;
    lines.push(`## ${title} (${entries.length})`, "");
    entries.forEach((line) => lines.push(`- ${line.text}`));
    lines.push("");
  }
  return lines.join("\n");
}
