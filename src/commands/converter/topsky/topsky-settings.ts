import { lex, stripComment, TopSkyLine, warn } from "./topsky-lexer";
import { isPluginMapColour } from "./topsky-plugin-colours";

// What the maps stage reads from TopSkySettings.txt and TopSkySettingsLocal.txt: the colours a
// maps file names without a COLORDEF, and which set of plugin defaults applies to the rest.
export interface TopSkySettings {
  // Keyed by the colour's name without its "Color_" prefix.
  colours: Record<string, number[]>;
  // A Color_ line whose value is not r,g,b, kept so the map that names it can say so.
  unreadableColours: Record<string, TopSkyLine>;
  coopans: boolean;
}

const COLOUR_PREFIX = "Color_";
const COOPANS_SETTING = "Setup_COOPANS";

export function emptySettings(): TopSkySettings {
  return { colours: {}, unreadableColours: {}, coopans: false };
}

function readColour(value: string): number[] | null {
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length !== 3) return null;
  const components = parts.map(Number);
  const valid = parts.every((part) => /^\d+$/.test(part)) && components.every((c) => c <= 255);
  return valid ? components : null;
}

/**
 * Reads one settings file onto `settings`, a later file overriding an earlier one as the plugin
 * loads them. The shared lexer splits on the first of ':' or ',', which cuts an r,g,b value apart,
 * so a setting is read from the line's raw text.
 *
 * Only the general part is read. A "[text]" or "{id}" line opens a section the plugin applies to
 * a matching login callsign or position, and a package build has neither.
 */
export function parseSettings(file: string, content: string, settings: TopSkySettings): TopSkySettings {
  let inSection = false;

  for (const line of lex(file, content)) {
    const text = stripComment(line.raw).text;
    if (text.startsWith("[") || text.startsWith("{")) {
      inSection = true;
      continue;
    }

    const equals = text.indexOf("=");
    const name = (equals < 0 ? text : text.slice(0, equals)).trim();
    const value = equals < 0 ? "" : text.slice(equals + 1).trim();
    // Only the colours a maps file may name are of interest here.
    const isColour =
      name.startsWith(COLOUR_PREFIX) && isPluginMapColour(name.slice(COLOUR_PREFIX.length));
    if (!isColour && name !== COOPANS_SETTING) continue;

    if (inSection) {
      warn(line, `${name} sits in a login callsign or position section, which a package build does not apply`);
      continue;
    }

    if (name === COOPANS_SETTING) {
      settings.coopans = value === "1";
      continue;
    }

    const colourName = name.slice(COLOUR_PREFIX.length);
    const colour = readColour(value);
    if (colour) {
      settings.colours[colourName] = colour;
      delete settings.unreadableColours[colourName];
    } else {
      settings.unreadableColours[colourName] = line;
    }
  }
  return settings;
}
