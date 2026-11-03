"use strict";
// Puts a converted airborne section into a copy of an existing labels.json, changing the text of that one value
// and nothing else: every other key, its formatting and its order stay byte for byte.
Object.defineProperty(exports, "__esModule", { value: true });
exports.replaceAirborne = replaceAirborne;
function replaceAirborne(text, section) {
    const document = JSON.parse(text);
    if (document === null || typeof document !== "object" || Array.isArray(document)) {
        throw new Error("the labels.json to convert into is not a JSON object");
    }
    const indent = detectIndent(text);
    const value = JSON.stringify(section, null, indent).replace(/\n/g, `\n${indent}`);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const span = topLevelValue(text, "airborne");
    if (span)
        return text.slice(0, span.start) + value.replace(/\n/g, eol) + text.slice(span.end);
    // No airborne key yet: it goes last.
    const close = text.lastIndexOf("}");
    const before = text.slice(0, close).replace(/\s+$/, "");
    const comma = before.endsWith("{") ? "" : ",";
    return `${before}${comma}${eol}${indent}"airborne": ${value.replace(/\n/g, eol)}${eol}}${text.slice(close + 1)}`;
}
function detectIndent(text) {
    const match = /\n([ \t]+)"/.exec(text);
    return match ? match[1] : "  ";
}
// The span of a top-level key's value, found by walking the text with strings and nesting tracked.
function topLevelValue(text, key) {
    let depth = 0;
    let index = 0;
    while (index < text.length) {
        const char = text[index];
        if (char === '"') {
            const end = stringEnd(text, index);
            if (depth === 1 && JSON.parse(text.slice(index, end)) === key) {
                let cursor = end;
                while (/\s/.test(text[cursor]))
                    cursor++;
                if (text[cursor] === ":") {
                    cursor++;
                    while (/\s/.test(text[cursor]))
                        cursor++;
                    return { start: cursor, end: valueEnd(text, cursor) };
                }
            }
            index = end;
            continue;
        }
        if (char === "{" || char === "[")
            depth++;
        else if (char === "}" || char === "]")
            depth--;
        index++;
    }
    return undefined;
}
function stringEnd(text, start) {
    let index = start + 1;
    while (index < text.length) {
        if (text[index] === "\\")
            index += 2;
        else if (text[index] === '"')
            return index + 1;
        else
            index++;
    }
    throw new Error("unterminated string in the labels.json to convert into");
}
function valueEnd(text, start) {
    if (text[start] === '"')
        return stringEnd(text, start);
    if (text[start] !== "{" && text[start] !== "[") {
        let index = start;
        while (index < text.length && !/[,}\]\s]/.test(text[index]))
            index++;
        return index;
    }
    let depth = 0;
    let index = start;
    while (index < text.length) {
        const char = text[index];
        if (char === '"') {
            index = stringEnd(text, index);
            continue;
        }
        if (char === "{" || char === "[")
            depth++;
        else if (char === "}" || char === "]") {
            depth--;
            if (depth === 0)
                return index + 1;
        }
        index++;
    }
    throw new Error("unbalanced brackets in the labels.json to convert into");
}
//# sourceMappingURL=into.js.map