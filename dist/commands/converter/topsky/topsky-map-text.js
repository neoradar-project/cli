"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseFontSize = parseFontSize;
exports.parseFontStyle = parseFontStyle;
exports.parseTextAlign = parseTextAlign;
exports.parseOffset = parseOffset;
const topsky_lexer_1 = require("./topsky-lexer");
// FONTSIZE:Type:Size or FONTSIZE:0. Null clears the size back to the default; undefined is a line
// that could not be read and changes nothing.
function parseFontSize(line) {
    const [, type, sizeText] = line.fields;
    if (type === "0" && sizeText === undefined)
        return null;
    const size = Number(sizeText);
    if (!Number.isFinite(size) || size <= 0) {
        (0, topsky_lexer_1.warn)(line, "FONTSIZE needs a type (=, +, - or *) and a positive size, or 0");
        return undefined;
    }
    switch (type) {
        case "=":
            return { fontSize: size };
        case "*":
            return { fontScale: size };
        case "+":
            return { fontSizeDelta: size };
        case "-":
            return { fontSizeDelta: -size };
    }
    (0, topsky_lexer_1.warn)(line, `FONTSIZE type "${type ?? ""}" is none of =, +, - or *`);
    return undefined;
}
// FONTSTYLE:Weight:Italic:Underline:Strikethrough or FONTSTYLE:0. Null clears; undefined changes
// nothing. A weight of 0 is the default; underline and strikethrough are written and not drawn.
function parseFontStyle(line) {
    const [, weightText, italic, underline, strikethrough] = line.fields;
    if (weightText === "0" && italic === undefined)
        return null;
    const weight = Number(weightText);
    if (!Number.isFinite(weight) || weight < 0 || weight > 1000) {
        (0, topsky_lexer_1.warn)(line, "FONTSTYLE needs a weight from 0 to 1000 and three 1 or 0 flags, or 0");
        return undefined;
    }
    const style = {};
    if (weight > 0)
        style.fontWeight = String(Math.min(900, Math.max(100, Math.round(weight / 100) * 100)));
    if (italic === "1")
        style.italic = true;
    if (underline === "1")
        style.underline = true;
    if (strikethrough === "1")
        style.strikethrough = true;
    if (style.underline || style.strikethrough)
        (0, topsky_lexer_1.warn)(line, "underlined and struck-through text is written but not drawn yet");
    return style;
}
// TEXTALIGN flags, or the flags after a TEXT/ or SYMBOL/: L, C or R across and T, C or B down;
// centred both ways is the default and writes nothing. Undefined is flags that cannot be read.
function parseTextAlign(line, flags) {
    let across = null;
    let down = null;
    for (const flag of flags.trim().toUpperCase()) {
        if ((flag === "L" || flag === "R") && across === null)
            across = flag;
        else if ((flag === "T" || flag === "B") && down === null)
            down = flag;
        else if (flag === "C" && across === null)
            across = flag;
        else if (flag === "C" && down === null)
            down = flag;
        else {
            (0, topsky_lexer_1.warn)(line, `text alignment "${flags}" is not L, C or R followed by T, C or B`);
            return undefined;
        }
    }
    return {
        ...(across === "L" ? { anchor: "start" } : across === "R" ? { anchor: "end" } : {}),
        ...(down === "T" ? { baseline: "top" } : down === "B" ? { baseline: "bottom" } : {}),
    };
}
// The pixel offset a TEXT or SYMBOL label is drawn at, right and down positive. Undefined when a
// field is there but is no number.
function parseOffset(line, xIndex) {
    const xText = line.fields[xIndex];
    const yText = line.fields[xIndex + 1];
    if (xText === undefined && yText === undefined)
        return null;
    const x = Number(xText);
    const y = Number(yText);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        (0, topsky_lexer_1.warn)(line, `label offset "${xText ?? ""}:${yText ?? ""}" is not two numbers of pixels`);
        return undefined;
    }
    return x === 0 && y === 0 ? null : [x, y];
}
//# sourceMappingURL=topsky-map-text.js.map