"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SOLID = void 0;
exports.parseLineStyleDef = parseLineStyleDef;
exports.parseStyle = parseStyle;
exports.parseFillPattern = parseFillPattern;
const topsky_lexer_1 = require("./topsky-lexer");
exports.SOLID = { dashArray: null, hidden: false };
const BUILT_IN = {
    solid: exports.SOLID,
    dash: { dashArray: [18, 6], hidden: false },
    dot: { dashArray: [3, 3], hidden: false },
    dashdot: { dashArray: [9, 6, 3, 6], hidden: false },
    dashdotdot: { dashArray: [9, 3, 3, 3, 3, 3], hidden: false },
    alternate: { dashArray: [1, 1], hidden: false },
    null: { dashArray: null, hidden: true },
};
// The guide's limit on a LINESTYLEDEF array.
const MAX_STYLE_VALUES = 16;
// LINESTYLEDEF:Name:Brush:Hatch[:Array], keyed by the name lowercased. Null when unreadable.
function parseLineStyleDef(line) {
    const [, name, brush, , array] = line.fields;
    if (!name || !brush) {
        (0, topsky_lexer_1.warn)(line, "LINESTYLEDEF needs a name, a brush style and a hatch style");
        return null;
    }
    const brushStyle = brush.toLowerCase();
    if (!["solid", "hatched", "null"].includes(brushStyle)) {
        (0, topsky_lexer_1.warn)(line, `brush style "${brush}" is none of Solid, Hatched or Null, so the style draws solid`);
    }
    if (brushStyle === "hatched")
        (0, topsky_lexer_1.warn)(line, "a hatched line style is drawn solid until NeoRadar draws hatches");
    if (brushStyle === "null")
        return [name.toLowerCase(), { dashArray: null, hidden: true }];
    if (!array)
        return [name.toLowerCase(), exports.SOLID];
    const values = array.split(",").map((value) => Number(value.trim()));
    if (values.length > MAX_STYLE_VALUES || values.some((value) => !Number.isFinite(value) || value <= 0)) {
        (0, topsky_lexer_1.warn)(line, `style array "${array}" is not up to ${MAX_STYLE_VALUES} positive numbers, so the style draws solid`);
        return [name.toLowerCase(), exports.SOLID];
    }
    return [name.toLowerCase(), { dashArray: values.length % 2 === 1 ? [...values, ...values] : values, hidden: false }];
}
// STYLE:Name[:Width]: the style a built-in or a LINESTYLEDEF names, and its width in pixels.
function parseStyle(line, defined) {
    const [, name, widthText] = line.fields;
    const key = (name ?? "").toLowerCase();
    let style = defined.get(key) ?? BUILT_IN[key];
    if (!style) {
        (0, topsky_lexer_1.warn)(line, `line style "${name ?? ""}" is neither a built-in style nor a LINESTYLEDEF, so it draws solid`);
        style = exports.SOLID;
    }
    if (widthText === undefined || widthText === "")
        return { style, width: 1 };
    const width = Number(widthText);
    if (!Number.isFinite(width) || width <= 0) {
        (0, topsky_lexer_1.warn)(line, `line width "${widthText}" is not a positive number, so it draws 1 pixel wide`);
        return { style, width: 1 };
    }
    return { style, width };
}
// The percentages a fill pattern takes, each a shortcut to GDI+'s percent hatch of that number
// (HatchStyle05Percent is 6, HatchStyle90Percent 17); 100 is a solid fill.
const PERCENT_HATCHES = new Map([[5, 6], [10, 7], [20, 8], [25, 9], [30, 10], [40, 11], [50, 12], [60, 13], [70, 14], [75, 15], [80, 16], [90, 17]]);
const MAX_HATCH = 52;
// A fill pattern (COORDPOLY's, a CATEGORYDEF's) at field `index`, as what the fillStyle carries beside
// its colours: nothing for 100, an opacity for a percentage below it, a hatch number for E0 to E52.
// Null is no fill at all.
function parseFillPattern(line, index = 1) {
    const text = (line.fields[index] ?? "").trim().toUpperCase();
    if (text === "0")
        return null;
    if (/^E\d+$/.test(text) && Number(text.slice(1)) <= MAX_HATCH)
        return { hatch: Number(text.slice(1)) };
    const percentage = Number(text);
    if (percentage === 100)
        return {};
    const hatch = PERCENT_HATCHES.get(percentage);
    if (hatch !== undefined)
        return { hatch };
    (0, topsky_lexer_1.warn)(line, `fill pattern "${line.fields[index] ?? ""}" is none of 0, the guide's percentages or E0 to E52, so it fills solid`);
    return {};
}
//# sourceMappingURL=topsky-map-styles.js.map