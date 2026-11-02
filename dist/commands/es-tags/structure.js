"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.typeName = exports.GROUND_NO_RADAR = exports.GROUND_S_MODE = exports.FLIGHT_PLAN_TRACK = exports.UNIDENTIFIED_TYPES = exports.RADAR_TYPE_SELECTORS = exports.defaultStructure = exports.DEFAULT_SOURCE = void 0;
exports.defaultSettings = defaultSettings;
exports.readEsSettings = readEsSettings;
exports.settingLines = settingLines;
exports.usedTypes = usedTypes;
exports.typesLeftOut = typesLeftOut;
exports.levelStates = levelStates;
const fs_1 = __importDefault(require("fs"));
const tags_file_1 = require("./tags-file");
const SETTING_KEYS = [
    ["allowAssumedTagDown", "m_AllowAssumedACTagDown"],
    ["allowConcernedTagDown", "m_AllowConcernedACTagDown"],
    ["allowCorrelatedTagDown", "m_AllowCorrelatedTAGDown"],
    ["showDetailedOverUntagged", "m_ShowDetailedOverUntagged"],
];
// The UK AC screen's values (Settings/AC/AC_General.txt).
const DEFAULTS = {
    allowAssumedTagDown: false,
    allowConcernedTagDown: true,
    allowCorrelatedTagDown: true,
    showDetailedOverUntagged: true,
};
exports.DEFAULT_SOURCE = "default, the UK AC screen's value";
function defaultSettings() {
    const sources = {};
    for (const [name] of SETTING_KEYS)
        sources[name] = exports.DEFAULT_SOURCE;
    return { ...DEFAULTS, sources };
}
// Reads the four options from a EuroScope General settings file (key:value lines); an option the file does not
// hold keeps its default, and a value other than 0 or 1 is refused.
function readEsSettings(file) {
    const settings = defaultSettings();
    fs_1.default.readFileSync(file, "latin1")
        .split(/\r?\n/)
        .forEach((line, index) => {
        const separator = line.indexOf(":");
        if (separator < 0)
            return;
        const key = line.slice(0, separator).trim();
        const known = SETTING_KEYS.find(([, settingKey]) => settingKey === key);
        if (!known)
            return;
        const value = line.slice(separator + 1).trim();
        if (value !== "0" && value !== "1")
            throw new Error(`${file} line ${index + 1}: ${key} is ${value}, not 0 or 1`);
        settings[known[0]] = value === "1";
        settings.sources[known[0]] = `${file} line ${index + 1}`;
    });
    return settings;
}
function settingLines(settings) {
    return SETTING_KEYS.map(([name, key]) => `${key}: ${settings[name] ? 1 : 0} (${settings.sources[name]})`);
}
const defaultStructure = () => ({ screen: "radar", noRadar: false, settings: defaultSettings() });
exports.defaultStructure = defaultStructure;
const MODE_S = ["AND", [[">=", "radarCoverage", "4"], ["in", "surveillanceCapability", "3 4"]]];
const FILED_MODE_S = ["in", "surveillanceCapability", "3 4"];
const CORRELATED = ["in", "correlationState", "2 3"];
// EuroScope's decision tree for a radar screen in catalog keys.
exports.RADAR_TYPE_SELECTORS = {
    0: ["==", "correlationState", "0"],
    1: ["AND", [["==", "correlationState", "1"], ["NOT", [MODE_S]]]],
    2: ["AND", [["==", "correlationState", "1"], MODE_S]],
    3: ["AND", [CORRELATED, ["NOT", [FILED_MODE_S]]]],
    4: ["AND", [CORRELATED, FILED_MODE_S]],
};
exports.UNIDENTIFIED_TYPES = [0, 1, 2];
exports.FLIGHT_PLAN_TRACK = 5;
exports.GROUND_S_MODE = 6;
exports.GROUND_NO_RADAR = 7;
// The tag types the screen draws: the five radar types on a radar screen, the one ground type on a ground screen.
function usedTypes(structure) {
    if (structure.screen === "ground")
        return [{ tagType: structure.noRadar ? exports.GROUND_NO_RADAR : exports.GROUND_S_MODE }];
    return [0, 1, 2, 3, 4].map((tagType) => ({ tagType, applyWhen: exports.RADAR_TYPE_SELECTORS[tagType] }));
}
function typesLeftOut(structure) {
    const leftOut = [{ tagType: exports.FLIGHT_PLAN_TRACK, why: "NeoRadar draws no flight-plan-only track" }];
    if (structure.screen === "radar") {
        leftOut.push({ tagType: exports.GROUND_S_MODE, why: "EuroScope uses it only on a screen in a ground mode, and this is a radar screen (--screen radar)" });
        leftOut.push({ tagType: exports.GROUND_NO_RADAR, why: "EuroScope uses it only on a screen in a ground mode, and this is a radar screen (--screen radar)" });
    }
    else {
        const other = structure.noRadar ? exports.GROUND_S_MODE : exports.GROUND_NO_RADAR;
        leftOut.push({ tagType: other, why: structure.noRadar ? "the screen has no radar (--no-radar)" : "the screen has radar (no --no-radar)" });
        for (const tagType of [0, 1, 2, 3, 4])
            leftOut.push({ tagType, why: "EuroScope uses the radar types only on a radar screen, and this is a ground screen (--screen ground)" });
    }
    return leftOut;
}
const NOT_ASSUMED = ["kUnconcerned", "kNotified", "kIntruder", "kConcerned"];
const ASSUMED = ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer"];
// EuroScope's attention states 1 and 2 (coordinated, entry soon), which m_AllowConcernedACTagDown forces up.
// An intruder is not one: EuroScope has no such state and leaves it Untagged.
const CONCERNED = ["kNotified", "kConcerned"];
// The attention states each level serves. An unidentified track is always Untagged (the manual: it cannot be
// tagged up), so it has no Tagged level and its Untagged rows serve every state.
function levelStates(tagType, settings) {
    if (exports.UNIDENTIFIED_TYPES.includes(tagType)) {
        return { untagged: undefined, tagged: [], detailed: settings.showDetailedOverUntagged ? undefined : [] };
    }
    let untagged = [...NOT_ASSUMED];
    let tagged = [...ASSUMED];
    if (!settings.allowConcernedTagDown) {
        untagged = untagged.filter((state) => !CONCERNED.includes(state));
        tagged = [...tagged, ...CONCERNED];
    }
    if (!settings.allowCorrelatedTagDown) {
        tagged = [...tagged, ...untagged];
        untagged = [];
    }
    return { untagged, tagged, detailed: settings.showDetailedOverUntagged ? undefined : tagged };
}
const typeName = (tagType) => tags_file_1.TAG_TYPES[tagType];
exports.typeName = typeName;
//# sourceMappingURL=structure.js.map