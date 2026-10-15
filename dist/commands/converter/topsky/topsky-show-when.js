"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.callsignEntry = exports.listEntry = exports.ALWAYS = void 0;
exports.parseMapActive = parseMapActive;
exports.filterConditionOf = filterConditionOf;
exports.filtersShowWhen = filtersShowWhen;
exports.showWhenOf = showWhenOf;
exports.conditionOfActivation = conditionOfActivation;
const layer_file_1 = require("../../../helper/layer-file");
const topsky_active_1 = require("./topsky-active");
const topsky_lexer_1 = require("./topsky-lexer");
// The empty condition, which always holds: TopSky's ACTIVE:1.
exports.ALWAYS = [];
// TopSky's lists are regexes over whole names; a plain name and names joined by `|` are read.
const PLAIN_NAME = /^[A-Za-z0-9_]+$/;
// What a line that cannot be read leaves undrawn, said in its warning.
const NEVER_SHOWS_THE_MAP = "this line never shows the map";
function entriesOf(line, field, what, consequence) {
    const text = (field ?? "").trim();
    if (!text || text === "*")
        return [];
    const entries = [];
    for (const entry of text.split(/[,;]/).map((part) => part.trim())) {
        if (!entry || entry === "*")
            continue;
        const alternatives = entry.split("|").map((part) => part.trim());
        if (alternatives.some((name) => !PLAIN_NAME.test(name))) {
            (0, topsky_lexer_1.warn)(line, `${what} entry "${entry}" is a regular expression, which a map condition does not read, so ${consequence}`);
            return null;
        }
        entries.push([...new Set(alternatives)]);
    }
    return entries;
}
function listsOf(line, fields, what, consequence = NEVER_SHOWS_THE_MAP) {
    const lists = [];
    for (const field of fields) {
        const entries = entriesOf(line, field, what, consequence);
        if (!entries)
            return null;
        lists.push(entries);
    }
    return lists;
}
/** One ACTIVE or AND_ACTIVE line to the rule it states, or null after a warning naming why it is not read. */
function parseMapActive(line, context) {
    const fields = line.fields;
    const first = (fields[1] ?? "").trim().toUpperCase();
    if (first === "ID" || first === "CALLSIGN") {
        const lists = listsOf(line, fields.slice(2, 6), `ACTIVE:${first}`);
        if (!lists)
            return null;
        const [yours, notYours, online, notOnline] = lists;
        if (first === "ID")
            warnOfUnknownPositions(line, lists, context);
        return { kind: first === "ID" ? "position" : "callsign", yours, notYours, online, notOnline };
    }
    if (first === "RWY") {
        const upper = fields.map((field) => (field ?? "").trim().toUpperCase());
        const arrAt = upper.indexOf("ARR");
        const depAt = upper.indexOf("DEP");
        if (arrAt < 0 || depAt < arrAt) {
            (0, topsky_lexer_1.warn)(line, "ACTIVE:RWY needs ARR and DEP lists, so this line never shows the map");
            return null;
        }
        const lists = listsOf(line, [fields[arrAt + 1], depAt > arrAt + 2 ? fields[arrAt + 2] : undefined, fields[depAt + 1], fields[depAt + 2]], "ACTIVE:RWY");
        if (!lists)
            return null;
        const [arr, notArr, dep, notDep] = lists;
        return { kind: "runways", arr, notArr, dep, notDep };
    }
    if (first === "AUP") {
        const lists = listsOf(line, [fields[2], fields[3]], "ACTIVE:AUP");
        if (!lists)
            return null;
        if (lists[0].length === 0) {
            (0, topsky_lexer_1.warn)(line, "ACTIVE:AUP names no area, so this line never shows the map");
            return null;
        }
        return { kind: "aup", ids: lists[0], secondary: lists[1] };
    }
    if (first === "AREA") {
        const lists = listsOf(line, [fields[2], fields[3]], "ACTIVE:AREA");
        if (!lists)
            return null;
        return { kind: "area", active: lists[0], notActive: lists[1] };
    }
    if (first === "MAP") {
        const type = (fields[2] ?? "").trim();
        const target = fields.slice(3).join(":").trim();
        const slash = target.indexOf("\\");
        if ((type !== "=" && type !== "!") || slash <= 0) {
            (0, topsky_lexer_1.warn)(line, "ACTIVE:MAP needs = or ! and Folder\\Map, so this line never shows the map");
            return null;
        }
        return { kind: "map", same: type === "=", uuid: (0, layer_file_1.layerSlug)(`${target.slice(slash + 1)}-${target.slice(0, slash)}`) };
    }
    if (first === "NOTAM" || first === "NOTAM_GROUP" || first === "AUP_GROUP") {
        (0, topsky_lexer_1.warn)(line, `ACTIVE:${first} has no source the client reads, so this line never shows the map`);
        return null;
    }
    const rule = (0, topsky_active_1.parseActive)(line);
    if (!rule)
        return null;
    if (rule.kind === "always")
        return { kind: "always" };
    if (rule.kind === "schedule") {
        if (rule.lowerFt !== undefined || rule.upperFt !== undefined || rule.userText !== undefined) {
            (0, topsky_lexer_1.warn)(line, "a map's schedule takes no limits or text, so they are not written");
        }
        return { kind: "schedule", rule };
    }
    (0, topsky_lexer_1.warn)(line, `ACTIVE:${first} is not read for a map, so this line never shows the map`);
    return null;
}
/**
 * A FILTER_ID or FILTER_CALLSIGN line as the condition the drawings after it are drawn under, its
 * four lists read as ACTIVE:ID's and ACTIVE:CALLSIGN's are. [] when every list is "*", and
 * ["unread", line] after a warning when a list cannot be read, which the client never draws.
 */
function filterConditionOf(line, context) {
    const lists = listsOf(line, line.fields.slice(1, 5), line.keyword, "what follows it in the map is never drawn");
    if (!lists)
        return ["unread", line.raw.trim()];
    const [yours, notYours, online, notOnline] = lists;
    if (line.keyword === "FILTER_ID")
        warnOfUnknownPositions(line, lists, context);
    return and(conditionsOf({ kind: line.keyword === "FILTER_ID" ? "position" : "callsign", yours, notYours, online, notOnline }));
}
/** The showWhen of a drawing under an ID and a callsign filter: both when both are set, null for none. */
function filtersShowWhen(id, callsign) {
    const condition = and([id, callsign].filter((filter) => filter !== null));
    return isAlways(condition) ? null : condition;
}
function warnOfUnknownPositions(line, lists, context) {
    if (!context.positions)
        return;
    const unknown = [...new Set(lists.flat(2))].filter((id) => !context.positions.has(id));
    if (unknown.length > 0) {
        (0, topsky_lexer_1.warn)(line, `names position ${unknown.join(", ")}, which the sector file's [POSITIONS] does not define, so that part never matches`);
    }
}
/**
 * A map's arms to its showWhen: the arms joined by OR, each the AND of its lines. ACTIVE:1 is []
 * and stands alone. An arm with a line that could not be read is dropped, and a map left with no
 * arm is written ["unread", ...] with its lines, which the client reports and never shows.
 */
function showWhenOf(arms, context) {
    if (arms.length === 0)
        return exports.ALWAYS;
    const readable = arms.filter((arm) => arm.rules.every((rule) => rule !== null));
    if (readable.length === 0)
        return ["unread", arms.flatMap((arm) => arm.lines.map((line) => line.raw.trim())).join(" | ")];
    const always = readable.find((arm) => arm.rules.some((rule) => rule.kind === "always"));
    if (always) {
        if (arms.length > 1)
            (0, topsky_lexer_1.warn)(always.lines[0], "ACTIVE:1 cannot be used with other ACTIVE lines, so the map is always shown");
        return exports.ALWAYS;
    }
    const conditions = foldedSchedules(readable, context.timezone).map((rules) => and(rules.flatMap(conditionsOf)));
    if (conditions.some(isAlways))
        return exports.ALWAYS;
    return or(conditions);
}
/**
 * An area's activation rule as the condition its entry's when holds, read as a map's ACTIVE line is.
 * ACTIVE:NOTAM has no source the client reads, so it is written ["unread", line], never active.
 */
function conditionOfActivation(rule) {
    const entries = (names) => names.map((name) => [name]);
    switch (rule.kind) {
        case "always":
            return exports.ALWAYS;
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
function foldedSchedules(arms, zone) {
    if (!arms.every((arm) => arm.rules.length === 1 && arm.rules[0].kind === "schedule"))
        return arms.map((arm) => arm.rules);
    const rules = arms.map((arm) => arm.rules[0].rule);
    return (0, topsky_active_1.foldSchedules)(rules, zone).rules.map((rule) => [{ kind: "schedule", rule }]);
}
function conditionsOf(rule) {
    switch (rule.kind) {
        case "always":
            return [];
        case "position":
            return controllerParts(rule, "myPosition", "onlinePositions", exports.listEntry);
        case "callsign":
            return controllerParts(rule, "myCallsignEntry", "onlineCallsigns", exports.callsignEntry);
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
            if (rule.secondary.length === 0)
                return [first];
            return [or([first, and([...noneOf(rule.ids, "aupAreas"), or(rule.secondary.flat().map((id) => has("aupAreas", id)))])])];
        }
        case "area":
            return [...allOf(rule.active, "activeAreas"), ...noneOf(rule.notActive, "activeAreas")];
        case "map":
            return [rule.same ? has("shownItems", rule.uuid) : ["NOT", [has("shownItems", rule.uuid)]]];
    }
}
// Yours and not-yours read the controller's own; online needs every entry, not-online none.
function controllerParts(rule, own, online, spell) {
    const parts = [];
    if (rule.yours.length > 0)
        parts.push(oneOf(own, rule.yours.flat(), spell));
    if (rule.notYours.length > 0)
        parts.push(["NOT", [oneOf(own, rule.notYours.flat(), spell)]]);
    parts.push(...allOf(rule.online, online, spell), ...noneOf(rule.notOnline, online, spell));
    return parts;
}
// A session list is space-joined, so a name is one entry with each run of whitespace an underscore, as the client lists it.
const listEntry = (name) => name.trim().split(/\s+/).join("_");
exports.listEntry = listEntry;
// TopSky compares callsigns with each run of underscores as one, as myCallsignEntry and onlineCallsigns spell them.
const callsignEntry = (name) => (0, exports.listEntry)(name).replace(/_+/g, "_");
exports.callsignEntry = callsignEntry;
const has = (key, entry, spell = exports.listEntry) => ["has", key, spell(entry)];
const oneOf = (key, names, spell) => {
    const distinct = [...new Set(names.map(spell))];
    return distinct.length === 1 ? ["==", key, distinct[0]] : ["in", key, distinct.join(" ")];
};
// Every entry holds: one of its alternatives is in the list.
const allOf = (entries, key, spell = exports.listEntry) => entries.map((alternatives) => or([...new Set(alternatives.map(spell))].map((name) => has(key, name, spell))));
// No entry holds: none of any of its alternatives is in the list.
const noneOf = (entries, key, spell = exports.listEntry) => entries.length === 0 ? [] : [["NOT", [...new Set(entries.flat().map(spell))].map((name) => has(key, name, spell))]];
const isAlways = (condition) => Array.isArray(condition) && condition.length === 0;
const and = (conditions) => {
    const parts = conditions.filter((condition) => !isAlways(condition));
    return parts.length === 0 ? exports.ALWAYS : parts.length === 1 ? parts[0] : ["AND", parts];
};
const or = (conditions) => (conditions.length === 1 ? conditions[0] : ["OR", conditions]);
//# sourceMappingURL=topsky-show-when.js.map