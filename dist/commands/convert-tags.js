"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.convertTags = convertTags;
exports.structureOf = structureOf;
exports.convertTagsCommand = convertTagsCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ajv_1 = __importDefault(require("ajv"));
const decisions_1 = require("./es-tags/decisions");
const mapper_1 = require("./es-tags/mapper");
const prompt_1 = require("./es-tags/prompt");
const structure_1 = require("./es-tags/structure");
const tables_1 = require("./es-tags/tables");
const tags_file_1 = require("./es-tags/tags-file");
const validateLabels = new ajv_1.default({ allErrors: true, strict: false }).compile(tables_1.LABELS_SCHEMA);
const slug = (name) => name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "family";
// Asks what the tables cannot decide (unless told not to, or there is no terminal), then writes the draft and the
// report. Undecided questions leave no draft: they are written to the questions file and the run fails.
async function convertTags(tagsFile, options, io) {
    const base = slug(options.family);
    const result = {
        ok: false,
        out: options.out ?? `${base}.labels.json`,
        report: options.report ?? `${base}.report.md`,
        decisions: options.decisions ?? "es-tags-decisions.json",
        questions: options.questions ?? `${base}.questions.md`,
        open: [],
    };
    const print = io?.print ?? ((text) => console.log(text));
    const structure = structureOf(options);
    const family = (0, tags_file_1.findFamily)((0, tags_file_1.parseTagsFile)(fs_1.default.readFileSync(tagsFile, "latin1")), options.family);
    const questions = (0, mapper_1.planQuestions)(family, structure);
    const decisions = (0, decisions_1.readDecisions)(result.decisions);
    let open = (0, mapper_1.openQuestions)(questions, decisions);
    const interactive = !options.yes && (io !== undefined || process.stdin.isTTY === true);
    if (open.length > 0 && interactive) {
        print(`${family.name}: ${questions.length} question(s), ${open.length} not answered by ${result.decisions}.`);
        const terminal = io ? undefined : (0, prompt_1.terminalIo)();
        try {
            await (0, prompt_1.askQuestions)(open, decisions, io ?? terminal, (latest) => (0, decisions_1.writeDecisions)(result.decisions, latest));
        }
        finally {
            terminal?.close();
        }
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
    if (!validateLabels(conversion.labels)) {
        throw new Error(`the draft for ${family.name} does not validate against labels.schema.json: ${JSON.stringify(validateLabels.errors)}`);
    }
    fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(result.out)), { recursive: true });
    fs_1.default.writeFileSync(result.out, `${JSON.stringify(conversion.labels, null, 2)}\n`);
    fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(result.report)), { recursive: true });
    fs_1.default.writeFileSync(result.report, (0, mapper_1.formatReportMarkdown)(family, conversion, path_1.default.basename(tagsFile)));
    print(`Wrote ${result.out} and ${result.report}.`);
    result.ok = true;
    return result;
}
function structureOf(options) {
    const screen = options.screen ?? "radar";
    if (screen !== "radar" && screen !== "ground")
        throw new Error(`--screen is radar or ground, not ${screen}`);
    if (options.noRadar && screen !== "ground")
        throw new Error("--no-radar is for a ground screen (--screen ground)");
    return { screen, noRadar: options.noRadar === true, settings: options.esSettings ? (0, structure_1.readEsSettings)(options.esSettings) : (0, structure_1.defaultSettings)() };
}
async function convertTagsCommand(tagsFile, options) {
    try {
        const result = await convertTags(tagsFile, options);
        if (!result.ok)
            process.exitCode = 1;
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
//# sourceMappingURL=convert-tags.js.map