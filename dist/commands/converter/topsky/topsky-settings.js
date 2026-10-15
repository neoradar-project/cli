"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AREA_DISPLAY_SETTINGS = void 0;
exports.emptySettings = emptySettings;
exports.parseSettings = parseSettings;
const topsky_lexer_1 = require("./topsky-lexer");
const topsky_plugin_colours_1 = require("./topsky-plugin-colours");
const COLOUR_PREFIX = "Color_";
const COOPANS_SETTING = "Setup_COOPANS";
const AUP_URL_SETTING = "HTTP_AUP_URL";
const PRE_ACTIVE_SETTING = "Areas_PreActiveTime";
const MAX_PRE_ACTIVE_S = 3600;
exports.AREA_DISPLAY_SETTINGS = [
    "Areas_Label_Font",
    "Areas_Label_FontSize",
    "Areas_Label_Name",
    "Areas_Label_MapText",
    "Areas_Label_UserText",
    "Areas_Label_Levels",
    "Areas_Label_Times",
    "Areas_Label_NextPeriod",
    "Areas_AUP_UserText",
];
function emptySettings() {
    return { colours: {}, unreadableColours: {}, coopans: false, areaDisplay: {} };
}
// The server fetches it, so a plugin-relative path (".\" or "..\") names nothing it can read.
function readAupUrl(line, value, settings) {
    if (value === "") {
        delete settings.aupUrl;
        return;
    }
    let protocol = "";
    try {
        protocol = new URL(value).protocol;
    }
    catch {
        protocol = "";
    }
    if (protocol !== "http:" && protocol !== "https:") {
        (0, topsky_lexer_1.warn)(line, `${AUP_URL_SETTING} is not an http or https URL, which the server cannot fetch, so no AUP notice is read`);
        delete settings.aupUrl;
        return;
    }
    settings.aupUrl = value;
}
function readColour(value) {
    const parts = value.split(",").map((part) => part.trim());
    if (parts.length !== 3)
        return null;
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
function parseSettings(file, content, settings) {
    let inSection = false;
    for (const line of (0, topsky_lexer_1.lex)(file, content)) {
        const text = (0, topsky_lexer_1.stripComment)(line.raw).text;
        if (text.startsWith("[") || text.startsWith("{")) {
            inSection = true;
            continue;
        }
        const equals = text.indexOf("=");
        const name = (equals < 0 ? text : text.slice(0, equals)).trim();
        const value = equals < 0 ? "" : text.slice(equals + 1).trim();
        // Only the colours a maps file may name, the COOPANS switch, the AUP URL, the pre-active time and the
        // area label settings are read.
        const isColour = name.startsWith(COLOUR_PREFIX) && (0, topsky_plugin_colours_1.isPluginMapColour)(name.slice(COLOUR_PREFIX.length));
        const isAreaDisplay = exports.AREA_DISPLAY_SETTINGS.includes(name);
        if (!isColour && !isAreaDisplay && name !== COOPANS_SETTING && name !== AUP_URL_SETTING && name !== PRE_ACTIVE_SETTING)
            continue;
        if (inSection) {
            (0, topsky_lexer_1.warn)(line, `${name} sits in a login callsign or position section, which a package build does not apply`);
            continue;
        }
        if (isAreaDisplay) {
            settings.areaDisplay[name] = value;
            continue;
        }
        if (name === COOPANS_SETTING) {
            settings.coopans = value === "1";
            continue;
        }
        if (name === AUP_URL_SETTING) {
            readAupUrl(line, value, settings);
            continue;
        }
        if (name === PRE_ACTIVE_SETTING) {
            const seconds = Number(value);
            if (/^\d+$/.test(value) && seconds <= MAX_PRE_ACTIVE_S)
                settings.areasPreActiveS = seconds;
            else
                (0, topsky_lexer_1.warn)(line, `${PRE_ACTIVE_SETTING} is not whole seconds from 0 to ${MAX_PRE_ACTIVE_S}, so TopSky's default applies`);
            continue;
        }
        const colourName = name.slice(COLOUR_PREFIX.length);
        const colour = readColour(value);
        if (colour) {
            settings.colours[colourName] = colour;
            delete settings.unreadableColours[colourName];
        }
        else {
            settings.unreadableColours[colourName] = line;
        }
    }
    return settings;
}
//# sourceMappingURL=topsky-settings.js.map