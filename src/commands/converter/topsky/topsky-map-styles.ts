import { TopSkyLine, warn } from "./topsky-lexer";

/**
 * TopSky's line styles. A built-in style is a GDI pen style, written as the dash pattern GDI draws
 * for a one-pixel pen, in pixels: NOT yet matched against a TopSky screenshot. A LINESTYLEDEF
 * array is taken as written, doubled when its length is odd, as GDI repeats it with dashes and
 * spaces swapped.
 */
export interface LineStyle {
  // null is a solid line.
  dashArray: number[] | null;
  // The Null style and a Null brush draw nothing.
  hidden: boolean;
}

export const SOLID: LineStyle = { dashArray: null, hidden: false };

const BUILT_IN: Record<string, LineStyle> = {
  solid: SOLID,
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
export function parseLineStyleDef(line: TopSkyLine): [string, LineStyle] | null {
  const [, name, brush, , array] = line.fields;
  if (!name || !brush) {
    warn(line, "LINESTYLEDEF needs a name, a brush style and a hatch style");
    return null;
  }
  const brushStyle = brush.toLowerCase();
  if (!["solid", "hatched", "null"].includes(brushStyle)) {
    warn(line, `brush style "${brush}" is none of Solid, Hatched or Null, so the style draws solid`);
  }
  if (brushStyle === "hatched") warn(line, "a hatched line style is drawn solid until NeoRadar draws hatches");
  if (brushStyle === "null") return [name.toLowerCase(), { dashArray: null, hidden: true }];

  if (!array) return [name.toLowerCase(), SOLID];
  const values = array.split(",").map((value) => Number(value.trim()));
  if (values.length > MAX_STYLE_VALUES || values.some((value) => !Number.isFinite(value) || value <= 0)) {
    warn(line, `style array "${array}" is not up to ${MAX_STYLE_VALUES} positive numbers, so the style draws solid`);
    return [name.toLowerCase(), SOLID];
  }
  return [name.toLowerCase(), { dashArray: values.length % 2 === 1 ? [...values, ...values] : values, hidden: false }];
}

// STYLE:Name[:Width]: the style a built-in or a LINESTYLEDEF names, and its width in pixels.
export function parseStyle(line: TopSkyLine, defined: Map<string, LineStyle>): { style: LineStyle; width: number } {
  const [, name, widthText] = line.fields;
  const key = (name ?? "").toLowerCase();
  let style = defined.get(key) ?? BUILT_IN[key];
  if (!style) {
    warn(line, `line style "${name ?? ""}" is neither a built-in style nor a LINESTYLEDEF, so it draws solid`);
    style = SOLID;
  }

  if (widthText === undefined || widthText === "") return { style, width: 1 };
  const width = Number(widthText);
  if (!Number.isFinite(width) || width <= 0) {
    warn(line, `line width "${widthText}" is not a positive number, so it draws 1 pixel wide`);
    return { style, width: 1 };
  }
  return { style, width };
}

// The percentages COORDPOLY takes as shortcuts to GDI+'s percent hatches; 100 is a solid fill.
const FILL_PERCENTAGES = [5, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];
const MAX_HATCH = 52;

// A fill pattern (COORDPOLY's, a CATEGORYDEF's) at field `index`, as what the fillStyle carries beside
// its colours: nothing for 100, an opacity for a percentage below it, a hatch number for E0 to E52.
// Null is no fill at all.
export function parseFillPattern(line: TopSkyLine, index = 1): { opacity?: number; hatch?: number } | null {
  const text = (line.fields[index] ?? "").trim().toUpperCase();
  if (text === "0") return null;
  if (/^E\d+$/.test(text) && Number(text.slice(1)) <= MAX_HATCH) {
    warn(line, `hatch fill ${text} is drawn as a half-opaque fill until NeoRadar draws hatches`);
    return { hatch: Number(text.slice(1)) };
  }
  const percentage = Number(text);
  if (FILL_PERCENTAGES.includes(percentage)) return percentage === 100 ? {} : { opacity: percentage / 100 };
  warn(line, `fill pattern "${line.fields[index] ?? ""}" is none of 0, the guide's percentages or E0 to E52, so it fills solid`);
  return {};
}
