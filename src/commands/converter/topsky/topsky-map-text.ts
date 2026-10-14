import { TopSkyLine, warn } from "./topsky-lexer";

/**
 * Text on a TopSky map: the FONTSIZE, FONTSTYLE and TEXTALIGN state a TEXT or SYMBOL label is
 * drawn with, written as a drawing's textStyle in the layer textStyle vocabulary (anchor
 * start/middle/end, baseline top/middle/bottom, fontWeight "100" to "900").
 */
export type FontSize = { fontSize: number } | { fontScale: number } | { fontSizeDelta: number };

export interface FontStyle {
  fontWeight?: string;
  italic?: true;
  underline?: true;
  strikethrough?: true;
}

export interface TextAlign {
  anchor?: "start" | "end";
  baseline?: "top" | "bottom";
}

// FONTSIZE:Type:Size or FONTSIZE:0. Null clears the size back to the default; undefined is a line
// that could not be read and changes nothing.
export function parseFontSize(line: TopSkyLine): FontSize | null | undefined {
  const [, type, sizeText] = line.fields;
  if (type === "0" && sizeText === undefined) return null;
  const size = Number(sizeText);
  if (!Number.isFinite(size) || size <= 0) {
    warn(line, "FONTSIZE needs a type (=, +, - or *) and a positive size, or 0");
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
  warn(line, `FONTSIZE type "${type ?? ""}" is none of =, +, - or *`);
  return undefined;
}

// FONTSTYLE:Weight:Italic:Underline:Strikethrough or FONTSTYLE:0. Null clears; undefined changes
// nothing. A weight of 0 is the default; underline and strikethrough are written and not drawn.
export function parseFontStyle(line: TopSkyLine): FontStyle | null | undefined {
  const [, weightText, italic, underline, strikethrough] = line.fields;
  if (weightText === "0" && italic === undefined) return null;
  const weight = Number(weightText);
  if (!Number.isFinite(weight) || weight < 0 || weight > 1000) {
    warn(line, "FONTSTYLE needs a weight from 0 to 1000 and three 1 or 0 flags, or 0");
    return undefined;
  }
  const style: FontStyle = {};
  if (weight > 0) style.fontWeight = String(Math.min(900, Math.max(100, Math.round(weight / 100) * 100)));
  if (italic === "1") style.italic = true;
  if (underline === "1") style.underline = true;
  if (strikethrough === "1") style.strikethrough = true;
  if (style.underline || style.strikethrough) warn(line, "underlined and struck-through text is written but not drawn yet");
  return style;
}

// TEXTALIGN flags, or the flags after a TEXT/ or SYMBOL/: L, C or R across and T, C or B down;
// centred both ways is the default and writes nothing. Undefined is flags that cannot be read.
export function parseTextAlign(line: TopSkyLine, flags: string): TextAlign | undefined {
  let across: string | null = null;
  let down: string | null = null;
  for (const flag of flags.trim().toUpperCase()) {
    if ((flag === "L" || flag === "R") && across === null) across = flag;
    else if ((flag === "T" || flag === "B") && down === null) down = flag;
    else if (flag === "C" && across === null) across = flag;
    else if (flag === "C" && down === null) down = flag;
    else {
      warn(line, `text alignment "${flags}" is not L, C or R followed by T, C or B`);
      return undefined;
    }
  }
  return {
    ...(across === "L" ? { anchor: "start" as const } : across === "R" ? { anchor: "end" as const } : {}),
    ...(down === "T" ? { baseline: "top" as const } : down === "B" ? { baseline: "bottom" as const } : {}),
  };
}

// The pixel offset a TEXT or SYMBOL label is drawn at, right and down positive. Undefined when a
// field is there but is no number.
export function parseOffset(line: TopSkyLine, xIndex: number): [number, number] | null | undefined {
  const xText = line.fields[xIndex];
  const yText = line.fields[xIndex + 1];
  if (xText === undefined && yText === undefined) return null;
  const x = Number(xText);
  const y = Number(yText);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    warn(line, `label offset "${xText ?? ""}:${yText ?? ""}" is not two numbers of pixels`);
    return undefined;
  }
  return x === 0 && y === 0 ? null : [x, y];
}
