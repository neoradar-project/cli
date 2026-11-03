"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.screenName = void 0;
exports.resolveProfilePath = resolveProfilePath;
exports.profileScreenKey = profileScreenKey;
exports.readProfile = readProfile;
exports.profileSetting = profileSetting;
exports.readAsrFamily = readAsrFamily;
exports.profileScreens = profileScreens;
exports.screensByFamily = screensByFamily;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const read_1 = require("./read");
// A profile path such as \..\..\Data\Settings\Tags.txt is relative to the profile's own folder, as EuroScope reads it.
function resolveProfilePath(profileFile, raw) {
    const value = raw.trim();
    if (/^[A-Za-z]:[\\/]/.test(value) || /^[\\/]{2}[^\\/]/.test(value))
        return path_1.default.normalize(value);
    const folder = path_1.default.resolve(path_1.default.dirname(profileFile));
    const root = path_1.default.parse(folder).root;
    const kept = path_1.default.relative(root, folder).split(path_1.default.sep).filter((part) => part !== "");
    for (const part of value.split(/[\\/]+/)) {
        if (part === "" || part === ".")
            continue;
        if (part !== "..")
            kept.push(part);
        else if (kept.pop() === undefined)
            throw new Error(`the path ${value} in the profile ${profileFile} climbs above the root of ${folder}`);
    }
    return path_1.default.join(root, ...kept);
}
// The key a profile's saved screen choice is filed under: its path under the EuroScope root, the folder its
// \..\..\ settings paths climb to, so the same profile keys alike on every machine. No such path: its full path.
function profileScreenKey(profile) {
    const folder = path_1.default.resolve(path_1.default.dirname(profile.file));
    for (const raw of profile.settings.values()) {
        const climbs = raw.trim().split(/[\\/]+/).filter((part) => part !== "").findIndex((part) => part !== "..");
        const up = climbs < 0 ? 0 : climbs;
        if (up === 0 || /^[A-Za-z]:[\\/]/.test(raw.trim()))
            continue;
        let root = folder;
        for (let step = 0; step < up; step++)
            root = path_1.default.dirname(root);
        return `screen|${path_1.default.relative(root, path_1.default.resolve(profile.file)).split(path_1.default.sep).join("\\")}`;
    }
    return `screen|${path_1.default.normalize(path_1.default.resolve(profile.file))}`;
}
function readProfile(file) {
    if (!fs_1.default.existsSync(file))
        throw new Error(`the profile ${file} does not exist`);
    const profile = { file, settings: new Map(), fastKeys: [], recentFiles: [] };
    for (const line of (0, read_1.readEuroScopeFile)(file).split(/\r?\n/)) {
        const fields = line.split("\t");
        if (fields[0] === "Settings" && fields.length >= 3)
            profile.settings.set(fields[1], fields.slice(2).join("\t"));
        else if (fields[0] === "ASRFastKeys" && fields.length >= 3)
            profile.fastKeys.push({ key: fields[1], asr: resolveProfilePath(file, fields[2]) });
        else if (fields[0] === "RecentFiles" && fields.length >= 3)
            profile.recentFiles.push(resolveProfilePath(file, fields[2]));
    }
    profile.fastKeys.sort((a, b) => Number(a.key) - Number(b.key) || a.key.localeCompare(b.key));
    return profile;
}
// The file a Settings line names, refused when the line is absent or the file is missing.
function profileSetting(profile, key) {
    const raw = profile.settings.get(key);
    if (raw === undefined)
        throw new Error(`the profile ${profile.file} has no "Settings ${key}" line`);
    const resolved = resolveProfilePath(profile.file, raw);
    if (!fs_1.default.existsSync(resolved))
        throw new Error(`the profile ${profile.file} names ${resolved} as ${key}, and it does not exist`);
    return resolved;
}
function readAsrFamily(file) {
    if (!fs_1.default.existsSync(file))
        throw new Error(`the ASR ${file} does not exist`);
    const line = (0, read_1.readEuroScopeFile)(file)
        .split(/\r?\n/)
        .find((candidate) => candidate.startsWith("TAGFAMILY:"));
    if (!line)
        throw new Error(`the ASR ${file} has no TAGFAMILY line`);
    return line.slice("TAGFAMILY:".length).trim();
}
// The screens a profile offers: its fast keys, else its recent ASRs (each once). An ASR that is missing or names no
// family is refused, so a listed screen is always one the converter can read.
function profileScreens(profile) {
    const fromKeys = profile.fastKeys.map(({ key, asr }) => ({ key: `fast key ${key}`, asr }));
    const recent = [...new Set(profile.recentFiles)].map((asr, index) => ({ key: `recent ${index + 1}`, asr }));
    const listed = fromKeys.length > 0 ? fromKeys : recent;
    return listed.map(({ key, asr }) => ({ key, asr, family: readAsrFamily(asr) }));
}
// The screens grouped by family, in the order a family is first met.
function screensByFamily(screens) {
    const groups = [];
    for (const screen of screens) {
        const group = groups.find((candidate) => candidate.family === screen.family);
        if (group)
            group.screens.push(screen);
        else
            groups.push({ family: screen.family, screens: [screen] });
    }
    return groups;
}
const screenName = (screen) => `${screen.key} ${path_1.default.basename(screen.asr, path_1.default.extname(screen.asr))}`;
exports.screenName = screenName;
//# sourceMappingURL=inputs.js.map