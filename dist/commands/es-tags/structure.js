"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.typeName = exports.GROUND_NO_RADAR = exports.GROUND_S_MODE = exports.FLIGHT_PLAN_TRACK = exports.UNIDENTIFIED_TYPES = exports.RADAR_TYPE_SELECTORS = exports.defaultStructure = exports.LEVEL_SETTINGS = exports.settingLine = exports.settingKey = exports.DEFAULT_SOURCE = void 0;
exports.defaultSettings = defaultSettings;
exports.readEsSettings = readEsSettings;
exports.settingLines = settingLines;
exports.usedTypes = usedTypes;
exports.typesLeftOut = typesLeftOut;
exports.levelStates = levelStates;
const fs_1 = __importDefault(require("fs"));
const tags_file_1 = require("./tags-file");
// The setting's key in the file and the UK AC screen's value (Settings/AC/AC_General.txt), the default.
const SETTINGS = [
    ["allowAssumedTagDown", "m_AllowAssumedACTagDown", false],
    ["allowConcernedTagDown", "m_AllowConcernedACTagDown", true],
    ["allowCorrelatedTagDown", "m_AllowCorrelatedTAGDown", true],
    ["showDetailedOverUntagged", "m_ShowDetailedOverUntagged", true],
    ["doNotUseAcceptedColor", "m_DoNotUseAcceptedColor", false],
    ["doNotUseRefusedColor", "m_DoNotUseRefusedColor", false],
    ["transparentTagBackground", "m_TransparentTagBackground", true],
    ["transparentDetailedTagBackground", "m_TransparentDetailedTagBackground", false],
    ["transparentDetailedTagSelectedItemBackground", "m_TransparentDetailedTagSelectedItemBackground", true],
    ["useArrDepTagBgColor", "m_UseArrDepTagBgColor", false],
    ["transparentAcListBackground", "SET_TransparentAcListBackground", true],
    ["transparentAcListSelectedBackground", "m_TransparentAcListSelectedBackground", false],
];
exports.DEFAULT_SOURCE = "default, the UK AC screen's value";
const settingKey = (name) => SETTINGS.find(([candidate]) => candidate === name)[1];
exports.settingKey = settingKey;
function defaultSettings() {
    const settings = { sources: {} };
    for (const [name, , value] of SETTINGS) {
        settings[name] = value;
        settings.sources[name] = exports.DEFAULT_SOURCE;
    }
    return settings;
}
// Reads the options from a EuroScope General settings file (key:value lines); an option the file does not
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
        const known = SETTINGS.find(([, settingKey]) => settingKey === key);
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
const settingLine = (settings, name) => `${(0, exports.settingKey)(name)}: ${settings[name] ? 1 : 0} (${settings.sources[name]})`;
exports.settingLine = settingLine;
function settingLines(settings, names) {
    return names.map((name) => (0, exports.settingLine)(settings, name));
}
exports.LEVEL_SETTINGS = ["allowAssumedTagDown", "allowConcernedTagDown", "allowCorrelatedTagDown", "showDetailedOverUntagged"];
const defaultStructure = () => ({ settings: defaultSettings() });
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
// The converter writes the airborne section alone, from the five radar types.
function usedTypes() {
    return [0, 1, 2, 3, 4].map((tagType) => ({ tagType, applyWhen: exports.RADAR_TYPE_SELECTORS[tagType] }));
}
function typesLeftOut() {
    return [
        { tagTypes: [exports.FLIGHT_PLAN_TRACK], why: "NeoRadar draws no flight-plan-only track" },
        { tagTypes: [exports.GROUND_S_MODE, exports.GROUND_NO_RADAR], why: "ground tags are authored separately: a Tags.txt cannot describe NeoRadar's ground section" },
    ];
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