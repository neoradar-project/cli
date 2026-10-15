import { lex, TopSkyLine, warn } from "./topsky-lexer";

/**
 * A TopSky SYMBOLDEF as a symbol in the element vocabulary of `systems/shapes.json`: logical
 * pixels, origin at the symbol centre, +y down, as TopSky's own. A MOVETO and LINETO run is a
 * line, its last point one pixel short as GDI's LineTo leaves it, or a polygon outline when it
 * returns to its start; a full ARC is a circle; SETPIXEL a filled one-pixel rect; POLYGON and
 * FILLARC filled polygons.
 */
export type ShapePoint = [number, number];
export type ShapeElement = Record<string, unknown>;

export interface MapSymbol {
  elements: ShapeElement[];
}

export const SYMBOL_ELEMENT_KEYWORDS = ["MOVETO", "LINETO", "SETPIXEL", "ARC", "FILLARC", "POLYGON"];

// TopSkySymbols.txt takes two element lines more than a maps file's SYMBOLDEF.
const TOPSKY_SYMBOL_ELEMENT_KEYWORDS = [...SYMBOL_ELEMENT_KEYWORDS, "ELLIPSE", "FILLRECT"];

// The plugin's own symbol types, which a map's SYMBOL line may name and TopSkySymbols.txt redraws.
export const TOPSKY_SYMBOL_TYPES = new Set([
  "PRIMARY", "PRIMARY_DIV", "NODAPS", "NODAPS_DIV", "NODAPS_SPI", "DAPS", "DAPS_DIV", "DAPS_SPI", "ADSB",
  "ADSB_DIV", "ADSB_SPI", "UNCONTROLLED", "COASTED", "FPASD_UNCONTROLLED", "FPASD_CONTROLLED", "HISTORY",
  "AIRPORT", "HOTSPOT", "FIX", "NDB", "VOR", "MARKER", "LEADER",
]);

/** TopSkySymbols.txt: each SYMBOL:Type and its element lines as a shape, keyed by the type in capitals. */
export function parseTopSkySymbols(file: string, content: string): Record<string, MapSymbol> {
  const symbols: Record<string, MapSymbol> = {};
  let symbol: SymbolBuilder | null = null;
  const finish = () => {
    if (symbol) symbols[symbol.name.toUpperCase()] = symbol.finish();
    symbol = null;
  };
  for (const line of lex(file, content)) {
    if (line.keyword === "SYMBOL") {
      finish();
      const type = (line.fields[1] ?? "").trim().toUpperCase();
      if (TOPSKY_SYMBOL_TYPES.has(type)) symbol = new SymbolBuilder(line);
      else warn(line, `"${line.fields[1] ?? ""}" is not one of TopSky's symbol types, so its definition is not used`);
      continue;
    }
    if (!TOPSKY_SYMBOL_ELEMENT_KEYWORDS.includes(line.keyword)) {
      warn(line, `"${line.fields[0]}" is not a TopSkySymbols.txt keyword, so the line is not read`);
      continue;
    }
    if (symbol) symbol.add(line);
    else warn(line, `${line.keyword} is outside a SYMBOL definition, so it draws nothing`);
  }
  finish();
  return symbols;
}

// The step, in degrees, of an arc the shapes vocabulary cannot hold, drawn as line segments.
const ARC_STEP_DEGREES = 10;

export class SymbolBuilder {
  readonly name: string;
  private readonly elements: ShapeElement[] = [];
  private run: ShapePoint[] = [];
  private pen: ShapePoint = [0, 0];

  constructor(header: TopSkyLine) {
    this.name = (header.fields[1] ?? "").trim();
  }

  // One element line of the definition. False when it could not be read; the line is warned.
  add(line: TopSkyLine): boolean {
    const numbers = line.fields.slice(1).map((field) => Number(field));
    if (numbers.some((value) => !Number.isFinite(value))) {
      warn(line, `${line.keyword} needs numbers of pixels`);
      return false;
    }
    switch (line.keyword) {
      case "MOVETO":
        return this.expect(line, numbers, 2) && this.moveTo([numbers[0], numbers[1]]);
      case "LINETO":
        return this.expect(line, numbers, 2) && this.lineTo([numbers[0], numbers[1]]);
      case "SETPIXEL":
        if (!this.expect(line, numbers, 2)) return false;
        this.endRun();
        this.elements.push({ rect: { center: [numbers[0], numbers[1]], size: [1, 1] }, fill: true });
        return true;
      case "ARC":
      case "FILLARC":
        return this.arc(line, numbers, line.keyword === "FILLARC");
      case "ELLIPSE":
        if (numbers.length !== 3 && numbers.length !== 4) {
          warn(line, "ELLIPSE needs X:Y:Radius or X:Y:RadiusX:RadiusY");
          return false;
        }
        return this.arc(line, [...numbers, 0, 360], true);
      case "FILLRECT": {
        if (!this.expect(line, numbers, 4)) return false;
        const [left, top, right, bottom] = numbers;
        if (right <= left || bottom <= top) {
          warn(line, "FILLRECT needs its right edge right of its left and its bottom below its top");
          return false;
        }
        this.endRun();
        this.elements.push({ rect: { center: [(left + right) / 2, (top + bottom) / 2], size: [right - left, bottom - top] }, fill: true });
        return true;
      }
      case "POLYGON":
        if (numbers.length < 6 || numbers.length % 2 !== 0) {
          warn(line, "POLYGON needs at least three X:Y pairs");
          return false;
        }
        this.endRun();
        this.elements.push({ polygon: pairs(numbers), fill: true });
        return true;
    }
    return false;
  }

  finish(): MapSymbol {
    this.endRun();
    return { elements: this.elements };
  }

  private expect(line: TopSkyLine, numbers: number[], count: number): boolean {
    if (numbers.length === count) return true;
    warn(line, `${line.keyword} needs ${count} numbers`);
    return false;
  }

  private moveTo(at: ShapePoint): boolean {
    this.endRun();
    this.pen = at;
    return true;
  }

  private lineTo(at: ShapePoint): boolean {
    if (this.run.length === 0) this.run.push(this.pen);
    this.run.push(at);
    this.pen = at;
    return true;
  }

  private endRun() {
    const run = this.run;
    this.run = [];
    if (run.length < 2) return;
    const [first, last] = [run[0], run[run.length - 1]];
    if (run.length > 3 && first[0] === last[0] && first[1] === last[1]) {
      this.elements.push({ polygon: run.slice(0, -1) });
      return;
    }
    const before = run[run.length - 2];
    const shortened: ShapePoint = [last[0] - Math.sign(last[0] - before[0]), last[1] - Math.sign(last[1] - before[1])];
    if (shortened[0] === before[0] && shortened[1] === before[1] && run.length === 2) {
      this.elements.push({ rect: { center: [...before], size: [1, 1] }, fill: true });
      return;
    }
    this.elements.push({ line: [...run.slice(0, -1), shortened] });
  }

  // ARC:X:Y:R:Start:End or ARC:X:Y:RX:RY:Start:End, angles from +x counterclockwise as GDI has
  // them; the shapes vocabulary counts from up, clockwise.
  private arc(line: TopSkyLine, numbers: number[], filled: boolean): boolean {
    if (numbers.length !== 5 && numbers.length !== 6) {
      warn(line, `${line.keyword} needs X:Y:Radius:Start:End or X:Y:RadiusX:RadiusY:Start:End`);
      return false;
    }
    this.endRun();
    const [x, y] = numbers;
    const [radiusX, radiusY] = numbers.length === 5 ? [numbers[2], numbers[2]] : [numbers[2], numbers[3]];
    const [start, end] = numbers.slice(-2);
    if (radiusX <= 0 || radiusY <= 0) {
      warn(line, `${line.keyword} needs a positive radius`);
      return false;
    }
    const sweep = end - start;
    const full = sweep === 0 || Math.abs(sweep) >= 360;
    if (!filled && radiusX === radiusY) {
      this.elements.push({ circle: { center: [x, y], radius: radiusX, ...(full ? {} : { start: clockwiseFromUp(end), end: clockwiseFromUp(start) }) } });
      return true;
    }

    const points = arcPoints(x, y, radiusX, radiusY, start, full ? start + 360 : end);
    if (filled) {
      warn(line, "a filled arc is drawn as its outline until NeoRadar fills shapes other than rectangles");
      this.elements.push({ polygon: full ? points.slice(0, -1) : [[x, y], ...points], fill: true });
    } else {
      this.elements.push({ line: points });
    }
    return true;
  }
}

function pairs(numbers: number[]): ShapePoint[] {
  const out: ShapePoint[] = [];
  for (let i = 0; i < numbers.length; i += 2) out.push([numbers[i], numbers[i + 1]]);
  return out;
}

function clockwiseFromUp(gdiDegrees: number): number {
  return (((90 - gdiDegrees) % 360) + 360) % 360;
}

// Points along an ellipse from one GDI angle to another, counterclockwise on screen, rounded to a
// hundredth of a pixel.
function arcPoints(x: number, y: number, radiusX: number, radiusY: number, from: number, to: number): ShapePoint[] {
  const span = ((to - from) % 360 + 360) % 360 || 360;
  const steps = Math.max(2, Math.ceil(span / ARC_STEP_DEGREES));
  const points: ShapePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const radians = ((from + (span * i) / steps) * Math.PI) / 180;
    points.push([round(x + radiusX * Math.cos(radians)), round(y - radiusY * Math.sin(radians))]);
  }
  return points;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
