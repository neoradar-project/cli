"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSafeSegment = isSafeSegment;
exports.sanitiseSegment = sanitiseSegment;
exports.assertSafeNamespace = assertSafeNamespace;
const BACKSLASH = String.fromCharCode(92);
const escapeCodePoint = (code) => `${BACKSLASH}u${code.toString(16).padStart(4, "0")}`;
const classBody = (ranges) => ranges.map(([from, to]) => (from === to ? escapeCodePoint(from) : `${escapeCodePoint(from)}-${escapeCodePoint(to)}`)).join("");
// The characters .NET's char.IsWhiteSpace accepts; JS's \s differs (it takes U+FEFF and omits U+0085).
const WHITESPACE = classBody([[9, 13], [0x20, 0x20], [0x85, 0x85], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a], [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000]]);
// Windows' invalid file-name characters, the strictest of the client's platforms: controls, " < > | : * ? and both slashes.
const INVALID = classBody([[0, 31], [0x22, 0x22], [0x3c, 0x3c], [0x3e, 0x3e], [0x7c, 0x7c], [0x3a, 0x3a], [0x2a, 0x2a], [0x3f, 0x3f], [0x5c, 0x5c], [0x2f, 0x2f]]);
const ONLY_WHITESPACE = new RegExp(`^[${WHITESPACE}]*$`);
const HAS_INVALID = new RegExp(`[${INVALID}]`);
const WHITESPACE_OR_INVALID_RUN = new RegExp(`[${WHITESPACE}${INVALID}]+`, "g");
// Mirrors the client's PackagePathSafety.IsSafeSegment: true when the value is usable as exactly one file or folder name.
function isSafeSegment(value) {
    if (typeof value !== "string" || ONLY_WHITESPACE.test(value))
        return false;
    if (value.startsWith("."))
        return false;
    if (HAS_INVALID.test(value))
        return false;
    if (value.endsWith(".") || value.endsWith(" "))
        return false;
    if (value.toLowerCase().endsWith(".app"))
        return false;
    return true;
}
// A lower-case safe segment made from free text, or undefined when nothing but separators would remain.
// Only what isSafeSegment refuses is stripped, so a name the client already accepted keeps its namespace.
function sanitiseSegment(value) {
    let result = value.toLowerCase().replace(WHITESPACE_OR_INVALID_RUN, "_");
    for (let previous = ""; previous !== result;) {
        previous = result;
        result = result.replace(/\.app$/, "").replace(/^\.+/, "").replace(/\.+$/, "");
    }
    if (/^_*$/.test(result))
        return undefined;
    return isSafeSegment(result) ? result : undefined;
}
function assertSafeNamespace(value, field) {
    if (isSafeSegment(value))
        return;
    throw new Error(`${field} ${JSON.stringify(value)} must be one safe folder name: no slash, backslash, colon or other Windows-reserved character, no leading dot, no trailing dot or space, and not ending in .app`);
}
//# sourceMappingURL=path-safety.js.map