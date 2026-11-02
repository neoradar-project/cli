import fs from "fs";
import path from "path";
import Ajv from "ajv";

import { readDecisions, writeDecisions } from "./es-tags/decisions";
import { convertFamily, formatQuestionsMarkdown, formatReportMarkdown, openQuestions, planQuestions } from "./es-tags/mapper";
import { PromptIo, askQuestions, terminalIo } from "./es-tags/prompt";
import { Structure, defaultSettings, readEsSettings } from "./es-tags/structure";
import { LABELS_SCHEMA } from "./es-tags/tables";
import { findFamily, parseTagsFile } from "./es-tags/tags-file";

export interface ConvertTagsOptions {
  family: string;
  out?: string;
  report?: string;
  decisions?: string;
  questions?: string;
  // Never ask: the decisions file must answer everything.
  yes?: boolean;
  // The EuroScope screen the family is used on: radar (default) or ground.
  screen?: string;
  // On a ground screen, the screen has no radar: Ground no radar instead of Ground S mode.
  noRadar?: boolean;
  // A EuroScope General settings file whose four tag-down options adjust the tagging levels.
  esSettings?: string;
}

export interface ConvertTagsResult {
  ok: boolean;
  out: string;
  report: string;
  decisions: string;
  questions: string;
  open: string[];
}

const validateLabels = new Ajv({ allErrors: true, strict: false }).compile(LABELS_SCHEMA);

const slug = (name: string): string => name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "family";

// Asks what the tables cannot decide (unless told not to, or there is no terminal), then writes the draft and the
// report. Undecided questions leave no draft: they are written to the questions file and the run fails.
export async function convertTags(tagsFile: string, options: ConvertTagsOptions, io?: PromptIo): Promise<ConvertTagsResult> {
  const base = slug(options.family);
  const result: ConvertTagsResult = {
    ok: false,
    out: options.out ?? `${base}.labels.json`,
    report: options.report ?? `${base}.report.md`,
    decisions: options.decisions ?? "es-tags-decisions.json",
    questions: options.questions ?? `${base}.questions.md`,
    open: [],
  };
  const print = io?.print ?? ((text: string) => console.log(text));

  const structure = structureOf(options);
  const family = findFamily(parseTagsFile(fs.readFileSync(tagsFile, "latin1")), options.family);
  const questions = planQuestions(family, structure);
  const decisions = readDecisions(result.decisions);
  let open = openQuestions(questions, decisions);

  const interactive = !options.yes && (io !== undefined || process.stdin.isTTY === true);
  if (open.length > 0 && interactive) {
    print(`${family.name}: ${questions.length} question(s), ${open.length} not answered by ${result.decisions}.`);
    const terminal = io ? undefined : terminalIo();
    try {
      await askQuestions(open, decisions, io ?? terminal!, (latest) => writeDecisions(result.decisions, latest));
    } finally {
      terminal?.close();
    }
    open = openQuestions(questions, decisions);
  }

  if (open.length > 0) {
    fs.writeFileSync(result.questions, formatQuestionsMarkdown(family, open));
    result.open = open.map((question) => question.key);
    print(`${open.length} question(s) are not decided, so no draft was written. They are in ${result.questions}:`);
    open.forEach((question) => print(`  ${question.key}  ${question.name}`));
    print(`Answer them by running again in a terminal without --yes, or write them into ${result.decisions}.`);
    return result;
  }

  const conversion = convertFamily(family, questions, decisions, structure);
  if (!validateLabels(conversion.labels)) {
    throw new Error(`the draft for ${family.name} does not validate against labels.schema.json: ${JSON.stringify(validateLabels.errors)}`);
  }
  fs.mkdirSync(path.dirname(path.resolve(result.out)), { recursive: true });
  fs.writeFileSync(result.out, `${JSON.stringify(conversion.labels, null, 2)}\n`);
  fs.mkdirSync(path.dirname(path.resolve(result.report)), { recursive: true });
  fs.writeFileSync(result.report, formatReportMarkdown(family, conversion, path.basename(tagsFile)));
  print(`Wrote ${result.out} and ${result.report}.`);
  result.ok = true;
  return result;
}

export function structureOf(options: ConvertTagsOptions): Structure {
  const screen = options.screen ?? "radar";
  if (screen !== "radar" && screen !== "ground") throw new Error(`--screen is radar or ground, not ${screen}`);
  if (options.noRadar && screen !== "ground") throw new Error("--no-radar is for a ground screen (--screen ground)");
  return { screen, noRadar: options.noRadar === true, settings: options.esSettings ? readEsSettings(options.esSettings) : defaultSettings() };
}

export async function convertTagsCommand(tagsFile: string, options: ConvertTagsOptions): Promise<void> {
  try {
    const result = await convertTags(tagsFile, options);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
