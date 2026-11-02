"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.openQuestions = exports.functionKey = exports.itemKey = exports.HIDDEN_TOGGLE_GROUP = exports.LABELS_SCHEMA_URL = void 0;
exports.planQuestions = planQuestions;
exports.answers = answers;
exports.convertFamily = convertFamily;
exports.formatQuestion = formatQuestion;
exports.optionsOf = optionsOf;
exports.formatQuestionsMarkdown = formatQuestionsMarkdown;
exports.formatReportMarkdown = formatReportMarkdown;
const rank_1 = require("./rank");
const tables_1 = require("./tables");
const tags_file_1 = require("./tags-file");
exports.LABELS_SCHEMA_URL = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/systems/labels.schema.json";
const MODE_S = ["AND", [[">=", "radarCoverage", "4"], ["in", "surveillanceCapability", "3 4"]]];
const FILED_MODE_S = ["in", "surveillanceCapability", "3 4"];
const CORRELATED = ["in", "correlationState", "2 3"];
// The five radar types are EuroScope's decision tree in catalog keys; 5 to 7 are asked.
const EXACT_TYPE_SELECTORS = {
    0: ["==", "correlationState", "0"],
    1: ["AND", [["==", "correlationState", "1"], ["NOT", [MODE_S]]]],
    2: ["AND", [["==", "correlationState", "1"], MODE_S]],
    3: ["AND", [CORRELATED, ["NOT", [FILED_MODE_S]]]],
    4: ["AND", [CORRELATED, FILED_MODE_S]],
};
const UNCORRELATED_TYPES = [0, 1, 2];
const TYPE_CHOICES = {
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
const LEVEL_CHOICES = [
    { id: "handoff-and-assumed", label: "Tagged while a handoff is in progress or assumed (kIncomingTransfer, kAssumed, kOutgoingTransfer); Untagged otherwise", untagged: UNCONCERNED_SIDE, tagged: ASSUMED_SIDE, differs: "EuroScope's defaults force Tagged exactly then, but its level is per aircraft and a double click tags any other flight up or down; NeoRadar has no per-aircraft level" },
    { id: "concerned", label: "Tagged for the six concerned states; Untagged for kUnconcerned", untagged: ["kUnconcerned"], tagged: CONCERNED, differs: "notified, intruder and concerned flights are Tagged where EuroScope leaves them at the level the controller chose" },
    { id: "untagged-only", label: "Untagged for every state; Tagged left out", untagged: "all", differs: "the Tagged rows are never shown" },
    { id: "tagged-only", label: "Tagged for every state; Untagged left out", tagged: "all", differs: "the Untagged rows are never shown" },
];
const HIDDEN_CHOICES = [
    { id: "leave-out", label: "leave them out of the Untagged and Tagged rows (the Detailed rows keep them)", differs: "EuroScope shows one for one aircraft after a Toggle item display click; NeoRadar cannot" },
    { id: "toggle-group", label: "keep them, in the toggle group HIDDEN", differs: "the view's tagTogglesMenu hides or shows them for every aircraft on that view, and they start shown" },
    { id: "always", label: "keep them, always shown", differs: "shown from the start, for every aircraft" },
];
exports.HIDDEN_TOGGLE_GROUP = "HIDDEN";
const HIDDEN_KEY = "option|default-hidden";
const LEVEL_KEY = "level|untagged-tagged";
const isLineBreak = (item) => item.itemPlugin === "" && item.itemId === 0;
const isLineBreakIfNotEmpty = (item) => item.itemPlugin === "" && item.itemId === 33;
const itemKey = (provider, id) => `item|${(0, tables_1.tableKey)(provider, id)}`;
exports.itemKey = itemKey;
const functionKey = (provider, id) => `function|${(0, tables_1.tableKey)(provider, id)}`;
exports.functionKey = functionKey;
function itemName(provider, id) {
    const entry = (0, tables_1.itemEntry)(provider, id);
    if (entry)
        return `${provider === tables_1.EUROSCOPE ? "EuroScope" : provider} item ${id}: ${entry.name}`;
    return (0, tables_1.findTable)(provider) ? `${provider} item ${id} (not in the ${provider} table)` : `${provider} item ${id} (no table for this plugin)`;
}
function functionName(provider, id) {
    const entry = (0, tables_1.functionEntry)(provider, id);
    if (entry)
        return `${provider === tables_1.EUROSCOPE ? "EuroScope" : provider} function ${id}: ${entry.name}`;
    return (0, tables_1.findTable)(provider) ? `${provider} function ${id} (not in the ${provider} table)` : `${provider} function ${id} (no table for this plugin)`;
}
function itemShows(provider, id) {
    const row = (0, tables_1.itemMapping)(provider, id);
    if ((row.kind === "near" || row.kind === "none") && row.shows)
        return row.shows;
    return (0, tables_1.itemEntry)(provider, id)?.shows ?? (0, tables_1.itemEntry)(provider, id)?.name ?? "not known";
}
function functionDoes(provider, id) {
    const row = (0, tables_1.functionMapping)(provider, id);
    if ((row.kind === "near" || row.kind === "none") && row.does)
        return row.does;
    return (0, tables_1.functionEntry)(provider, id)?.does ?? (0, tables_1.functionEntry)(provider, id)?.name ?? "not known";
}
function slotWhere(family, slot, row) {
    return `${family.name}, ${tags_file_1.TAG_TYPES[slot.tagType]}, ${slot.level}, row ${row}`;
}
// The slots a conversion uses: never an uncorrelated type's Tagged level, which EuroScope never shows.
function usedSlots(family) {
    return family.slots.filter((slot) => !(UNCORRELATED_TYPES.includes(slot.tagType) && slot.level === "tagged"));
}
// Every question the family raises, each once with every place it was met.
function planQuestions(family) {
    const questions = new Map();
    const meet = (question, where) => {
        const existing = questions.get(question.key);
        if (existing) {
            if (!existing.where.includes(where))
                existing.where.push(where);
            return;
        }
        questions.set(question.key, { ...question, where: [where] });
    };
    for (const tagType of [5, 6, 7]) {
        if (!family.slots.some((slot) => slot.tagType === tagType && slot.items.length > 0))
            continue;
        meet({ key: `tagType|${tagType}`, kind: "tagType", name: `tag type ${tagType}: ${tags_file_1.TAG_TYPES[tagType]}`, shows: tagTypeShows(tagType), choices: TYPE_CHOICES[tagType] }, family.name);
    }
    if (family.slots.some((slot) => !UNCORRELATED_TYPES.includes(slot.tagType) && slot.level !== "detailed")) {
        meet({ key: LEVEL_KEY, kind: "level", name: "tagging levels Untagged and Tagged", shows: "Untagged for aircraft the controller has not tagged up, Tagged once tagged up by a double click or forced by a handoff or an assume; Detailed is the hovered tag", choices: LEVEL_CHOICES }, family.name);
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
            if (!drawsNothing(item))
                lineHasItems = true;
            if (hidden && !drawsNothing(item)) {
                meet({ key: HIDDEN_KEY, kind: "option", name: "items hidden by default", shows: "Items EuroScope hides in the Untagged and Tagged levels until a Toggle item display click shows one for one aircraft", choices: HIDDEN_CHOICES }, `${where}: ${itemName((0, tables_1.providerOf)(item.itemPlugin), item.itemId)}`);
            }
            const itemQuestion = questionForItem(item);
            if (itemQuestion)
                meet(itemQuestion, where);
            for (const [fn, plugin] of [
                [item.leftFunction, item.leftFunctionPlugin],
                [item.rightFunction, item.rightFunctionPlugin],
            ]) {
                if (fn === 0)
                    continue;
                const functionQuestion = questionForFunction((0, tables_1.providerOf)(plugin), fn);
                if (functionQuestion)
                    meet(functionQuestion, `${where}, on ${itemName((0, tables_1.providerOf)(item.itemPlugin), item.itemId)}`);
            }
        }
    }
    return [...questions.values()];
}
function drawsNothing(item) {
    const provider = (0, tables_1.providerOf)(item.itemPlugin);
    const row = (0, tables_1.itemMapping)(provider, item.itemId);
    if (row.kind === "exact")
        return row.render.length === 0;
    return row.kind === "staticText" && item.text === "";
}
function tagTypeShows(tagType) {
    switch (tagType) {
        case 5:
            return "A flight plan EuroScope moves by dead reckoning, with no correlated radar target";
        case 6:
            return "Aircraft on a screen in a ground mode with Mode S radar";
        default:
            return "Aircraft on a screen in the ground mode with no radar at all";
    }
}
function questionForItem(item) {
    const provider = (0, tables_1.providerOf)(item.itemPlugin);
    const row = (0, tables_1.itemMapping)(provider, item.itemId);
    if (row.kind === "lineBreak" || row.kind === "lineBreakIfNotEmpty" || row.kind === "staticText" || row.kind === "exact")
        return undefined;
    const name = itemName(provider, item.itemId);
    const shows = itemShows(provider, item.itemId);
    const near = row.kind === "near" ? row.candidates : [];
    return {
        key: (0, exports.itemKey)(provider, item.itemId),
        kind: "item",
        name,
        shows,
        items: (0, rank_1.rankItemCandidates)(tagsOf((0, tables_1.itemEntry)(provider, item.itemId)?.name, shows), near),
    };
}
function questionForFunction(provider, id) {
    const row = (0, tables_1.functionMapping)(provider, id);
    if (row.kind === "exact")
        return undefined;
    const does = functionDoes(provider, id);
    const near = row.kind === "near" ? row.candidates : [];
    return {
        key: (0, exports.functionKey)(provider, id),
        kind: "function",
        name: functionName(provider, id),
        shows: does,
        actions: (0, rank_1.rankActionCandidates)(tagsOf((0, tables_1.functionEntry)(provider, id)?.name, does), near),
    };
}
// The name says what an item shows more cleanly than its description, which is read only when the name says nothing.
function tagsOf(name, description) {
    const fromName = (0, rank_1.semanticTags)(name ?? "");
    return fromName.length > 0 ? fromName : (0, rank_1.semanticTags)(description);
}
// A decision answers a question when it was given for the same name and in a form the question takes.
function answers(question, decision) {
    if (!decision || decision.name !== question.name)
        return false;
    const answer = decision.answer;
    if ("leaveOut" in answer)
        return question.kind === "item" || question.kind === "function";
    if ("use" in answer)
        return question.kind === "item" && answer.use.every((item) => item.itemName === "text" || (0, tables_1.isCatalogKey)(item.itemName));
    if ("text" in answer)
        return question.kind === "item";
    if ("action" in answer)
        return question.kind === "function" && tables_1.LABEL_CLICK_ACTIONS.includes(answer.action);
    return (question.choices ?? []).some((choice) => choice.id === answer.choice);
}
const openQuestions = (questions, decisions) => questions.filter((question) => !answers(question, decisions[question.key]));
exports.openQuestions = openQuestions;
function convertFamily(family, questions, decisions) {
    const open = (0, exports.openQuestions)(questions, decisions);
    if (open.length > 0)
        throw new Error(`${open.length} question(s) are not decided: ${open.map((question) => question.key).join(", ")}`);
    const report = [];
    const decided = new Map(questions.map((question) => [question.key, decisions[question.key]]));
    for (const question of questions) {
        report.push({ section: "decision", text: `${question.name}: ${describeAnswer(question, decided.get(question.key))} (decisions file)` });
    }
    const levelChoice = LEVEL_CHOICES.find((choice) => choice.id === choiceOf(decided.get(LEVEL_KEY)));
    const hiddenChoice = choiceOf(decided.get(HIDDEN_KEY)) ?? "leave-out";
    const context = { family, decided, hiddenChoice, report, exactSeen: new Set() };
    const variantsOf = (tagType, applyWhen) => {
        const variants = [];
        for (const level of ["detailed", "tagged", "untagged"]) {
            const slotNumber = tags_file_1.SLOTS_BY_TYPE[tagType][["untagged", "tagged", "detailed"].indexOf(level)];
            const slot = family.slots.find((candidate) => candidate.slot === slotNumber);
            const label = `${tags_file_1.TAG_TYPES[tagType]}, ${level} (slot ${slotNumber})`;
            if (!slot) {
                report.push({ section: "not carried", text: `${family.name}: ${label} is not in the family` });
                continue;
            }
            let states;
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
            const variant = { description: `${family.name}: ${label}`, rows: [] };
            if (level === "detailed")
                variant.detailed = true;
            if (applyWhen)
                variant.applyWhen = applyWhen;
            if (states)
                variant.applyToAttentionStates = states;
            const { rows: _placeholder, ...selectors } = variant;
            variants.push({ ...selectors, rows: buildRows(context, slot) });
        }
        return variants;
    };
    const airborne = [];
    const ground = [];
    const typeChoice = (tagType) => TYPE_CHOICES[tagType].find((choice) => choice.id === choiceOf(decided.get(`tagType|${tagType}`)));
    const typeHasItems = (tagType) => family.slots.some((slot) => slot.tagType === tagType && slot.items.length > 0);
    for (const tagType of [5, 0, 1, 2, 3, 4]) {
        if (tagType === 5) {
            const choice = typeChoice(5);
            if (!typeHasItems(5))
                continue;
            if (!choice || choice.id === "leave-out") {
                report.push({ section: "not carried", text: `${family.name}: ${tags_file_1.TAG_TYPES[5]} left out` });
                continue;
            }
            airborne.push(...variantsOf(5, choice.applyWhen));
            continue;
        }
        airborne.push(...variantsOf(tagType, EXACT_TYPE_SELECTORS[tagType]));
    }
    for (const tagType of [7, 6]) {
        if (!typeHasItems(tagType))
            continue;
        const choice = typeChoice(tagType);
        if (!choice || choice.id === "leave-out") {
            report.push({ section: "not carried", text: `${family.name}: ${tags_file_1.TAG_TYPES[tagType]} left out; aircraft on the ground take the airborne tags` });
            continue;
        }
        ground.push(...variantsOf(tagType, choice.applyWhen));
    }
    for (const [tagType, selector] of Object.entries(EXACT_TYPE_SELECTORS)) {
        report.push({ section: "decision", text: `tag type ${tagType}: ${tags_file_1.TAG_TYPES[Number(tagType)]}: applyWhen ${JSON.stringify(selector)} (exact table)` });
    }
    report.push({ section: "decision", text: "tagging level Detailed: detailed: true, the hovered tag (exact table)" });
    report.push({ section: "note", text: "No variant names applyToFilterStates, so traffic outside the profile's altitude filters draws no tag, as EuroScope draws no filtered target" });
    const labels = {
        $schema: exports.LABELS_SCHEMA_URL,
        ground: { labels: [...ground, ...airborne.map((variant) => ({ ...variant }))] },
        airborne: { labels: airborne },
    };
    return { labels, report: dedupe(report) };
}
const choiceOf = (decision) => (decision && "choice" in decision.answer ? decision.answer.choice : undefined);
function describeAnswer(question, decision) {
    const answer = decision.answer;
    if ("leaveOut" in answer)
        return "left out";
    if ("use" in answer)
        return (0, rank_1.renderLabel)(answer.use);
    if ("text" in answer)
        return `static text ${JSON.stringify(answer.text)}`;
    if ("action" in answer)
        return answer.action;
    return (question.choices ?? []).find((choice) => choice.id === answer.choice)?.label ?? answer.choice;
}
function buildRows(context, slot) {
    const { family, report } = context;
    const rows = [[]];
    let lineHasItems = false;
    let row = 1;
    for (const item of slot.items) {
        const where = slotWhere(family, slot, row);
        const provider = (0, tables_1.providerOf)(item.itemPlugin);
        const hidden = !item.defaultVisible && slot.level !== "detailed";
        if (isLineBreak(item)) {
            if (!lineHasItems)
                report.push({ section: "not carried", text: `${where}: a Next line on an empty line is a blank line in EuroScope; an empty row collapses in NeoRadar` });
            rows.push([]);
            row++;
            lineHasItems = false;
            continue;
        }
        if (isLineBreakIfNotEmpty(item)) {
            if (hidden)
                continue;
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
        if (rendered.length === 0)
            continue;
        if (item.separatorBefore)
            rendered[0] = withFirst(rendered[0], "separatorBefore", true);
        const clicks = clickActions(context, item);
        for (let index = 0; index < rendered.length; index++) {
            if (clicks.leftClick)
                rendered[index].leftClick = clicks.leftClick;
            if (clicks.rightClick)
                rendered[index].rightClick = clicks.rightClick;
            if (hidden && context.hiddenChoice === "toggle-group")
                rendered[index].toggleGroup = exports.HIDDEN_TOGGLE_GROUP;
        }
        if (item.minimumPosition > 0)
            report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} starts at column ${item.minimumPosition} at the earliest; NeoRadar has no minimum position` });
        if (provider === tables_1.EUROSCOPE && item.colourMode >= 2)
            report.push({ section: "not carried", text: `${where}: ${itemName(provider, item.itemId)} is coloured ${colourModeName(item.colourMode)}; a catalog-only labels.json cannot say that, a package rule can` });
        rows[rows.length - 1].push(...rendered);
        lineHasItems = true;
    }
    while (rows.length > 1 && rows[rows.length - 1].length === 0)
        rows.pop();
    if (rows.length === 1 && rows[0].length === 0)
        return [];
    return rows;
}
// separatorBefore leads the item's own keys so the draft reads as the client's files do.
function withFirst(item, key, value) {
    const { itemName: name, ...rest } = item;
    return { itemName: name, [key]: value, ...rest };
}
function renderItem(context, item, where) {
    const provider = (0, tables_1.providerOf)(item.itemPlugin);
    const row = (0, tables_1.itemMapping)(provider, item.itemId);
    if (row.kind === "staticText") {
        if (item.text === "")
            return [];
        return [{ itemName: "text", value: item.text }];
    }
    if (row.kind === "exact") {
        const key = (0, exports.itemKey)(provider, item.itemId);
        if (!context.exactSeen.has(key)) {
            context.exactSeen.add(key);
            const shown = row.render.length === 0 ? "draws nothing, written as nothing" : (0, rank_1.renderLabel)(row.render);
            context.report.push({ section: "decision", text: `${itemName(provider, item.itemId)}: ${shown} (exact table)${row.note ? `. ${row.note}` : ""}` });
        }
        return row.render.map((rendered) => structuredClone(rendered));
    }
    const decision = context.decided.get((0, exports.itemKey)(provider, item.itemId));
    if (!decision)
        throw new Error(`${where}: ${itemName(provider, item.itemId)} has no decision`);
    const answer = decision.answer;
    if ("leaveOut" in answer) {
        context.report.push({ section: "not carried", text: `${itemName(provider, item.itemId)}: left out; it shows: ${itemShows(provider, item.itemId)}` });
        return [];
    }
    if ("text" in answer)
        return [{ itemName: "text", value: answer.text }];
    if ("use" in answer)
        return answer.use.map((rendered) => structuredClone(rendered));
    throw new Error(`${where}: the decision for ${itemName(provider, item.itemId)} is not an item answer`);
}
function clickActions(context, item) {
    const result = {};
    const pick = (fn, plugin) => {
        if (fn === 0)
            return undefined;
        const provider = (0, tables_1.providerOf)(plugin);
        const row = (0, tables_1.functionMapping)(provider, fn);
        if (row.kind === "exact") {
            const key = (0, exports.functionKey)(provider, fn);
            if (!context.exactSeen.has(key)) {
                context.exactSeen.add(key);
                context.report.push({ section: "decision", text: `${functionName(provider, fn)}: ${row.action} (exact table)` });
            }
            return row.action;
        }
        const decision = context.decided.get((0, exports.functionKey)(provider, fn));
        if (!decision)
            throw new Error(`${functionName(provider, fn)} has no decision`);
        if ("leaveOut" in decision.answer) {
            context.report.push({ section: "not carried", text: `${functionName(provider, fn)}: left out; it does: ${functionDoes(provider, fn)}` });
            return undefined;
        }
        if ("action" in decision.answer)
            return decision.answer.action;
        throw new Error(`the decision for ${functionName(provider, fn)} is not a function answer`);
    };
    const left = pick(item.leftFunction, item.leftFunctionPlugin);
    const right = pick(item.rightFunction, item.rightFunctionPlugin);
    if (left)
        result.leftClick = left;
    if (right)
        result.rightClick = right;
    return result;
}
function colourModeName(mode) {
    if (mode === 2)
        return "by even or odd level";
    if (mode === 9)
        return "by arrival or departure";
    if (mode >= 3 && mode <= 8)
        return `in user colour ${mode - 2}`;
    return `in colour mode ${mode}`;
}
function dedupe(lines) {
    const seen = new Set();
    return lines.filter((line) => {
        const key = `${line.section}|${line.text}`;
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    });
}
// ---------------------------------------------------------------------------------------------------------------
// Text
function formatQuestion(question, index, total) {
    const lines = [`[${index}/${total}] ${question.name}`, `  Shows: ${question.shows}`];
    const shownWhere = question.where.slice(0, 4);
    lines.push(`  Where: ${shownWhere.join("; ")}${question.where.length > shownWhere.length ? `; and ${question.where.length - shownWhere.length} more` : ""}`);
    optionsOf(question).forEach((option, offset) => lines.push(`  ${offset + 1}) ${option.label}: ${option.differs}`));
    if (question.kind === "item" || question.kind === "function")
        lines.push("  0) leave out");
    if (question.kind === "item")
        lines.push('  Or type a catalog item name, or text:"..." for static text.');
    if (question.kind === "function")
        lines.push("  Or type a click action name.");
    return lines.join("\n");
}
function optionsOf(question) {
    if (question.items)
        return question.items;
    if (question.actions)
        return question.actions;
    return question.choices ?? [];
}
function formatQuestionsMarkdown(family, questions) {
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
        if (question.kind === "item" || question.kind === "function")
            lines.push("0. leave out");
        lines.push("");
    });
    return lines.join("\n");
}
function formatReportMarkdown(family, conversion, sourceFile) {
    const lines = [`# ${family.name}: EuroScope tags to labels.json`, "", `Source: ${sourceFile}, TAGFAMILY ${family.name} (line ${family.line}).`, ""];
    const sections = [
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
//# sourceMappingURL=mapper.js.map