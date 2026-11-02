"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.convertTags = convertTags;
exports.convertTagsCommand = convertTagsCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ajv_1 = __importDefault(require("ajv"));
const decisions_1 = require("./es-tags/decisions");
const inputs_1 = require("./es-tags/inputs");
const into_1 = require("./es-tags/into");
const mapper_1 = require("./es-tags/mapper");
const prompt_1 = require("./es-tags/prompt");
const structure_1 = require("./es-tags/structure");
const symbology_1 = require("./es-tags/symbology");
const tables_1 = require("./es-tags/tables");
const tags_file_1 = require("./es-tags/tags-file");
const ajv = new ajv_1.default({ allErrors: true, strict: false });
const validateLabels = ajv.compile(tables_1.LABELS_SCHEMA);
const validateSection = ajv.compile({ $ref: "#/$defs/section", $defs: tables_1.LABELS_SCHEMA.$defs });
const slug = (name) => name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "family";
// Asks what the tables cannot decide (unless told not to, or there is no terminal), then writes the airborne
// section and the report. Undecided questions leave no draft: they are written to the questions file and the run fails.
async function convertTags(options, io) {
    const print = io?.print ?? ((text) => console.log(text));
    const interactive = !options.yes && (io !== undefined || process.stdin.isTTY === true);
    const decisionsFile = options.decisions ?? "es-tags-decisions.json";
    const inputs = resolveInputs(options);
    const decisions = (0, decisions_1.readDecisions)(decisionsFile);
    const chosen = await chooseFamily(options, inputs, decisions, decisionsFile, interactive, io, print);
    const base = slug(chosen.family ?? "family");
    const result = {
        ok: false,
        out: options.out ?? (options.into ? `${base}.labels.json` : `${base}.airborne.json`),
        report: options.report ?? `${base}.report.md`,
        decisions: decisionsFile,
        questions: options.questions ?? `${base}.questions.md`,
        open: [],
    };
    if (chosen.family === undefined) {
        fs_1.default.writeFileSync(result.questions, (0, mapper_1.formatQuestionsMarkdown)({ name: path_1.default.basename(inputs.profile) }, [chosen.question]));
        result.open = [chosen.question.key];
        print(`No screen is chosen, so no draft was written. The profile's screens are in ${result.questions}:`);
        chosen.question.choices.forEach((choice) => print(`  ${choice.label}`));
        print("Choose one by running again in a terminal without --yes, or pass --asr or --family.");
        return result;
    }
    const structure = {
        settings: inputs.esSettings ? (0, structure_1.readEsSettings)(inputs.esSettings.path) : (0, structure_1.defaultSettings)(),
        symbology: inputs.symbology ? (0, symbology_1.parseSymbology)(inputs.symbology.path) : undefined,
    };
    const family = (0, tags_file_1.findFamily)((0, tags_file_1.parseTagsFile)(fs_1.default.readFileSync(inputs.tags.path, "latin1")), chosen.family);
    const questions = (0, mapper_1.planQuestions)(family, structure);
    let open = (0, mapper_1.openQuestions)(questions, decisions);
    if (open.length > 0 && interactive) {
        print(`${family.name}: ${questions.length} question(s), ${open.length} not answered by ${result.decisions}.`);
        await ask(open, decisions, decisionsFile, io);
        open = (0, mapper_1.openQuestions)(questions, decisions);
    }
    if (open.length > 0) {
        fs_1.default.writeFileSync(result.questions, (0, mapper_1.formatQuestionsMarkdown)(family, open));
        result.open = open.map((question) => question.key);
        print(`${open.length} question(s) are not decided, so no draft was written. They are in ${result.questions}:`);
        open.forEach((question) => print(`  ${question.key}  ${question.name}`));
        print(`Answer them by running again in a terminal without --yes, or write them into ${result.decisions}.`);
        return result;
    }
    const conversion = (0, mapper_1.convertFamily)(family, questions, decisions, structure);
    reportInputs(conversion, inputs, chosen);
    const output = options.into ? intoExisting(options.into, conversion) : airborneAlone(family.name, conversion);
    fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(result.out)), { recursive: true });
    fs_1.default.writeFileSync(result.out, output);
    fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(result.report)), { recursive: true });
    fs_1.default.writeFileSync(result.report, (0, mapper_1.formatReportMarkdown)(family, conversion, inputs.tags.path));
    print(`Wrote ${result.out} and ${result.report}.`);
    result.ok = true;
    return result;
}
// The profile names the files; an override replaces one. Without a profile the Tags.txt must be given.
function resolveInputs(options) {
    const override = (file) => {
        if (!fs_1.default.existsSync(file))
            throw new Error(`${file} does not exist`);
        return { path: file, source: "override" };
    };
    if (!options.profile) {
        if (!options.tags)
            throw new Error("--tags is required without --profile");
        if (!options.family && !options.asr)
            throw new Error("--family or --asr is required without --profile");
        return {
            tags: override(options.tags),
            esSettings: options.esSettings ? override(options.esSettings) : undefined,
            symbology: options.symbology ? override(options.symbology) : undefined,
            asr: options.asr,
        };
    }
    const profile = (0, inputs_1.readProfile)(options.profile);
    return {
        profile: options.profile,
        asr: options.asr,
        tags: options.tags ? override(options.tags) : { path: (0, inputs_1.profileSetting)(profile, "SettingsfileTAGS"), source: "profile" },
        esSettings: options.esSettings ? override(options.esSettings) : { path: (0, inputs_1.profileSetting)(profile, "Settingsfile"), source: "profile" },
        // A profile without a symbology line converts no colours; one naming a missing file is refused.
        symbology: options.symbology
            ? override(options.symbology)
            : profile.settings.has("SettingsfileSYMBOLOGY")
                ? { path: (0, inputs_1.profileSetting)(profile, "SettingsfileSYMBOLOGY"), source: "profile" }
                : undefined,
    };
}
const screenKey = (profile) => `screen|${path_1.default.basename(profile)}`;
// --family, else the ASR's TAGFAMILY, else the profile's screens: a saved choice, else asked, else none.
async function chooseFamily(options, inputs, decisions, decisionsFile, interactive, io, print) {
    if (options.family)
        return { family: options.family, source: "override" };
    if (inputs.asr)
        return { family: (0, inputs_1.readAsrFamily)(inputs.asr), source: "ASR", asr: inputs.asr };
    const profile = (0, inputs_1.readProfile)(inputs.profile);
    const screens = (0, inputs_1.profileScreens)(profile);
    if (screens.length === 0)
        throw new Error(`the profile ${inputs.profile} lists no fast key or recent ASR; pass --asr`);
    const question = {
        key: screenKey(inputs.profile),
        kind: "screen",
        name: `the screen of ${path_1.default.basename(inputs.profile)} to convert`,
        shows: "Each screen (ASR) draws one tag family; screens that share a family convert to the same airborne section",
        where: screens.map((screen) => `${(0, inputs_1.screenName)(screen)}: ${screen.family}`),
        choices: (0, inputs_1.screensByFamily)(screens).map((group) => ({
            id: group.family,
            label: `${group.family}: ${group.screens.map(inputs_1.screenName).join(", ")}`,
            differs: `${group.screens.length} screen(s) draw it`,
        })),
    };
    const saved = decisions[question.key];
    if (saved && (0, mapper_1.openQuestions)([question], decisions).length === 0 && "choice" in saved.answer) {
        return { family: saved.answer.choice, source: "decisions file" };
    }
    if (!interactive)
        return { question };
    print(`${path_1.default.basename(inputs.profile)} offers ${screens.length} screen(s).`);
    await ask([question], decisions, decisionsFile, io);
    const answered = decisions[question.key];
    if (!answered || !("choice" in answered.answer))
        return { question };
    return { family: answered.answer.choice, source: "decisions file" };
}
async function ask(questions, decisions, decisionsFile, io) {
    const terminal = io ? undefined : (0, prompt_1.terminalIo)();
    try {
        await (0, prompt_1.askQuestions)(questions, decisions, io ?? terminal, (latest) => (0, decisions_1.writeDecisions)(decisionsFile, latest));
    }
    finally {
        terminal?.close();
    }
}
function reportInputs(conversion, inputs, chosen) {
    const lines = [];
    if (inputs.profile)
        lines.push(`Profile: ${inputs.profile}`);
    lines.push(`Tags.txt: ${inputs.tags.path} (${inputs.tags.source})`);
    lines.push(inputs.esSettings ? `General settings: ${inputs.esSettings.path} (${inputs.esSettings.source})` : "General settings: none, so the UK AC values");
    lines.push(inputs.symbology ? `Symbology: ${inputs.symbology.path} (${inputs.symbology.source})` : "Symbology: none, so no colours are converted");
    lines.push(`Tag family: ${chosen.family} (${chosen.source}${chosen.asr ? ` ${chosen.asr}` : ""})`);
    conversion.report.unshift(...lines.map((text) => ({ section: "note", text: `Input ${text}` })));
}
// A copy of the vAcc's labels.json with only airborne replaced; the ground section and every other key survive.
function intoExisting(file, conversion) {
    const output = (0, into_1.replaceAirborne)(fs_1.default.readFileSync(file, "utf-8"), conversion.section);
    if (!validateLabels(JSON.parse(output))) {
        throw new Error(`${file} with the converted airborne section does not validate against labels.schema.json: ${JSON.stringify(validateLabels.errors)}`);
    }
    conversion.report.push({ section: "note", text: `Written into a copy of ${file}: only the value of airborne is replaced; every other key, the ground section included, keeps its text` });
    return output;
}
function airborneAlone(familyName, conversion) {
    if (!validateSection(conversion.section)) {
        throw new Error(`the airborne section for ${familyName} does not validate against labels.schema.json: ${JSON.stringify(validateSection.errors)}`);
    }
    conversion.report.push({ section: "note", text: "Written as the airborne section alone: the ground section and the root keys come from the vAcc's existing labels.json (or run with --into)" });
    return `${JSON.stringify(conversion.section, null, 2)}\n`;
}
async function convertTagsCommand(options) {
    try {
        const result = await convertTags(options);
        if (!result.ok)
            process.exitCode = 1;
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
//# sourceMappingURL=convert-tags.js.map