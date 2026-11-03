"use strict";
// Reads a EuroScope settings Tags.txt. The line formats are EuroScope 3.2.3.2's own writer (0x511790):
// TAGFAMILY:%s, TAGTYPE:%d:%d:%d and TAGITEM:%d:%s:%d:%d:%d:%d:%s:%d:%d:%s:%s:%d.
Object.defineProperty(exports, "__esModule", { value: true });
exports.SLOTS_BY_TYPE = exports.TAGGING_LEVELS = exports.TAG_TYPES = void 0;
exports.slotMeaning = slotMeaning;
exports.parseTagsFile = parseTagsFile;
exports.findFamily = findFamily;
exports.TAG_TYPES = [
    "Primary only",
    "Uncorrelated A+C mode",
    "Uncorrelated S mode",
    "Correlated A+C mode",
    "Correlated S mode",
    "Flight plan track",
    "Ground S mode",
    "Ground no radar",
];
exports.TAGGING_LEVELS = ["untagged", "tagged", "detailed"];
// CTagHierarchy's table (0x50ece0): tag type index to the TAGTYPE slot of each level, untagged, tagged, detailed.
exports.SLOTS_BY_TYPE = [
    [3, 8, 9],
    [10, 11, 12],
    [13, 14, 15],
    [0, 1, 2],
    [4, 16, 17],
    [5, 18, 19],
    [6, 20, 21],
    [7, 22, 23],
];
function slotMeaning(slot) {
    for (let tagType = 0; tagType < exports.SLOTS_BY_TYPE.length; tagType++) {
        const level = exports.SLOTS_BY_TYPE[tagType].indexOf(slot);
        if (level >= 0)
            return { tagType, level: exports.TAGGING_LEVELS[level] };
    }
    throw new Error(`TAGTYPE slot ${slot} is not one of EuroScope's 24`);
}
const TAGITEM_FIXED_AFTER_TEXT = 10;
function parseTagsFile(contents) {
    const families = [];
    let family;
    let slot;
    contents.split(/\r?\n/).forEach((raw, index) => {
        const lineNumber = index + 1;
        const line = raw.replace(/\s+$/, "");
        if (line === "" || line === "TAGS")
            return;
        if (line === "END") {
            family = undefined;
            slot = undefined;
            return;
        }
        if (line.startsWith("TAGFAMILY:")) {
            family = { line: lineNumber, name: line.slice("TAGFAMILY:".length), slots: [] };
            families.push(family);
            slot = undefined;
            return;
        }
        if (line.startsWith("TAGTYPE:")) {
            if (!family)
                throw new Error(`Tags.txt line ${lineNumber}: TAGTYPE before any TAGFAMILY`);
            const [slotText, primaryIndex, primaryLine] = numbers(line, "TAGTYPE:", 3, lineNumber);
            if (family.slots.some((existing) => existing.slot === slotText)) {
                throw new Error(`Tags.txt line ${lineNumber}: family ${family.name} has TAGTYPE ${slotText} twice`);
            }
            const meaning = slotMeaning(slotText);
            slot = { line: lineNumber, slot: slotText, ...meaning, primaryIndex, primaryLine, items: [] };
            family.slots.push(slot);
            return;
        }
        if (line.startsWith("TAGITEM:")) {
            if (!slot)
                throw new Error(`Tags.txt line ${lineNumber}: TAGITEM before any TAGTYPE`);
            slot.items.push(parseTagItem(raw.replace(/[\r\n]+$/, ""), lineNumber));
            return;
        }
        throw new Error(`Tags.txt line ${lineNumber}: not a TAGFAMILY, TAGTYPE or TAGITEM line: ${line}`);
    });
    return families;
}
// The free text may itself hold a colon; every field after it is fixed, so they are counted from the end.
function parseTagItem(line, lineNumber) {
    const fields = line.slice("TAGITEM:".length).split(":");
    if (fields.length < 2 + TAGITEM_FIXED_AFTER_TEXT) {
        throw new Error(`Tags.txt line ${lineNumber}: a TAGITEM has 12 fields, this one ${fields.length}: ${line}`);
    }
    const tail = fields.slice(fields.length - TAGITEM_FIXED_AFTER_TEXT);
    const text = fields.slice(1, fields.length - TAGITEM_FIXED_AFTER_TEXT).join(":");
    const int = (value, what) => {
        if (!/^-?\d+$/.test(value))
            throw new Error(`Tags.txt line ${lineNumber}: ${what} is not a number: ${line}`);
        return Number(value);
    };
    return {
        line: lineNumber,
        itemId: int(fields[0], "the item id"),
        text,
        primary: int(tail[0], "the primary flag") !== 0,
        separatorBefore: int(tail[1], "the separator flag") !== 0,
        leftFunction: int(tail[2], "the left button function"),
        rightFunction: int(tail[3], "the right button function"),
        itemPlugin: tail[4],
        minimumPosition: int(tail[5], "the minimum position"),
        defaultVisible: int(tail[6], "the default visibility") !== 0,
        leftFunctionPlugin: tail[7],
        rightFunctionPlugin: tail[8],
        colourMode: int(tail[9], "the colouring"),
    };
}
function numbers(line, prefix, count, lineNumber) {
    const fields = line.slice(prefix.length).split(":");
    if (fields.length !== count || fields.some((field) => !/^-?\d+$/.test(field))) {
        throw new Error(`Tags.txt line ${lineNumber}: expected ${count} numbers: ${line}`);
    }
    return fields.map(Number);
}
function findFamily(families, name) {
    const family = families.find((candidate) => candidate.name === name);
    if (!family) {
        throw new Error(`no TAGFAMILY ${name}; the file holds ${families.map((candidate) => candidate.name).join(", ")}`);
    }
    return family;
}
//# sourceMappingURL=tags-file.js.map