import fs from "fs";
import path from "path";
import Ajv from "ajv";

import { readDecisions, writeDecisions } from "./es-tags/decisions";
import { InputSource, ResolvedFile, profileScreens, profileSetting, readAsrFamily, readProfile, screenName, screensByFamily } from "./es-tags/inputs";
import { replaceAirborne } from "./es-tags/into";
import { Conversion, Decisions, Question, convertFamily, formatQuestionsMarkdown, formatReportMarkdown, openQuestions, planQuestions } from "./es-tags/mapper";
import { PromptIo, askQuestions, terminalIo } from "./es-tags/prompt";
import { Structure, defaultSettings, readEsSettings } from "./es-tags/structure";
import { parseSymbology } from "./es-tags/symbology";
import { LABELS_SCHEMA } from "./es-tags/tables";
import { findFamily, parseTagsFile } from "./es-tags/tags-file";

export interface ConvertTagsOptions {
  // The EuroScope profile (.prf) a controller loads: it names the Tags.txt and the General settings file.
  profile?: string;
  // The ASR of the screen: its TAGFAMILY line names the family.
  asr?: string;
  // Overrides, one input each.
  tags?: string;
  family?: string;
  esSettings?: string;
  symbology?: string;
  // An existing labels.json: the output is a copy of it with only airborne replaced.
  into?: string;
  out?: string;
  report?: string;
  decisions?: string;
  questions?: string;
  // Never ask: the decisions file must answer everything.
  yes?: boolean;
}

export interface ConvertTagsResult {
  ok: boolean;
  out: string;
  report: string;
  decisions: string;
  questions: string;
  open: string[];
}

const ajv = new Ajv({ allErrors: true, strict: false });
const validateLabels = ajv.compile(LABELS_SCHEMA);
const validateSection = ajv.compile({ $ref: "#/$defs/section", $defs: (LABELS_SCHEMA as { $defs: object }).$defs });

const slug = (name: string): string => name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "family";

interface Inputs {
  tags: ResolvedFile;
  esSettings?: ResolvedFile;
  symbology?: ResolvedFile;
  profile?: string;
  asr?: string;
}

// Asks what the tables cannot decide (unless told not to, or there is no terminal), then writes the airborne
// section and the report. Undecided questions leave no draft: they are written to the questions file and the run fails.
export async function convertTags(options: ConvertTagsOptions, io?: PromptIo): Promise<ConvertTagsResult> {
  const print = io?.print ?? ((text: string) => console.log(text));
  const interactive = !options.yes && (io !== undefined || process.stdin.isTTY === true);
  const decisionsFile = options.decisions ?? "es-tags-decisions.json";
  const inputs = resolveInputs(options);
  const decisions = readDecisions(decisionsFile);

  const chosen = await chooseFamily(options, inputs, decisions, decisionsFile, interactive, io, print);
  const base = slug(chosen.family ?? "family");
  const result: ConvertTagsResult = {
    ok: false,
    out: options.out ?? (options.into ? `${base}.labels.json` : `${base}.airborne.json`),
    report: options.report ?? `${base}.report.md`,
    decisions: decisionsFile,
    questions: options.questions ?? `${base}.questions.md`,
    open: [],
  };
  if (chosen.family === undefined) {
    fs.writeFileSync(result.questions, formatQuestionsMarkdown({ name: path.basename(inputs.profile!) }, [chosen.question!]));
    result.open = [chosen.question!.key];
    print(`No screen is chosen, so no draft was written. The profile's screens are in ${result.questions}:`);
    chosen.question!.choices!.forEach((choice) => print(`  ${choice.label}`));
    print("Choose one by running again in a terminal without --yes, or pass --asr or --family.");
    return result;
  }

  const structure: Structure = {
    settings: inputs.esSettings ? readEsSettings(inputs.esSettings.path) : defaultSettings(),
    symbology: inputs.symbology ? parseSymbology(inputs.symbology.path) : undefined,
  };
  const family = findFamily(parseTagsFile(fs.readFileSync(inputs.tags.path, "latin1")), chosen.family);
  const questions = planQuestions(family, structure);
  let open = openQuestions(questions, decisions);

  if (open.length > 0 && interactive) {
    print(`${family.name}: ${questions.length} question(s), ${open.length} not answered by ${result.decisions}.`);
    await ask(open, decisions, decisionsFile, io);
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
  reportInputs(conversion, inputs, chosen);
  const output = options.into ? intoExisting(options.into, conversion) : airborneAlone(family.name, conversion);
  fs.mkdirSync(path.dirname(path.resolve(result.out)), { recursive: true });
  fs.writeFileSync(result.out, output);
  fs.mkdirSync(path.dirname(path.resolve(result.report)), { recursive: true });
  fs.writeFileSync(result.report, formatReportMarkdown(family, conversion, inputs.tags.path));
  print(`Wrote ${result.out} and ${result.report}.`);
  result.ok = true;
  return result;
}

// The profile names the files; an override replaces one. Without a profile the Tags.txt must be given.
function resolveInputs(options: ConvertTagsOptions): Inputs {
  const override = (file: string): ResolvedFile => {
    if (!fs.existsSync(file)) throw new Error(`${file} does not exist`);
    return { path: file, source: "override" };
  };
  if (!options.profile) {
    if (!options.tags) throw new Error("--tags is required without --profile");
    if (!options.family && !options.asr) throw new Error("--family or --asr is required without --profile");
    return {
      tags: override(options.tags),
      esSettings: options.esSettings ? override(options.esSettings) : undefined,
      symbology: options.symbology ? override(options.symbology) : undefined,
      asr: options.asr,
    };
  }
  const profile = readProfile(options.profile);
  return {
    profile: options.profile,
    asr: options.asr,
    tags: options.tags ? override(options.tags) : { path: profileSetting(profile, "SettingsfileTAGS"), source: "profile" },
    esSettings: options.esSettings ? override(options.esSettings) : { path: profileSetting(profile, "Settingsfile"), source: "profile" },
    // A profile without a symbology line converts no colours; one naming a missing file is refused.
    symbology: options.symbology
      ? override(options.symbology)
      : profile.settings.has("SettingsfileSYMBOLOGY")
        ? { path: profileSetting(profile, "SettingsfileSYMBOLOGY"), source: "profile" }
        : undefined,
  };
}

interface ChosenFamily {
  family?: string;
  source?: InputSource;
  asr?: string;
  question?: Question;
}

const screenKey = (profile: string): string => `screen|${path.basename(profile)}`;

// --family, else the ASR's TAGFAMILY, else the profile's screens: a saved choice, else asked, else none.
async function chooseFamily(
  options: ConvertTagsOptions,
  inputs: Inputs,
  decisions: Decisions,
  decisionsFile: string,
  interactive: boolean,
  io: PromptIo | undefined,
  print: (text: string) => void,
): Promise<ChosenFamily> {
  if (options.family) return { family: options.family, source: "override" };
  if (inputs.asr) return { family: readAsrFamily(inputs.asr), source: "ASR", asr: inputs.asr };

  const profile = readProfile(inputs.profile!);
  const screens = profileScreens(profile);
  if (screens.length === 0) throw new Error(`the profile ${inputs.profile} lists no fast key or recent ASR; pass --asr`);
  const question: Question = {
    key: screenKey(inputs.profile!),
    kind: "screen",
    name: `the screen of ${path.basename(inputs.profile!)} to convert`,
    shows: "Each screen (ASR) draws one tag family; screens that share a family convert to the same airborne section",
    where: screens.map((screen) => `${screenName(screen)}: ${screen.family}`),
    choices: screensByFamily(screens).map((group) => ({
      id: group.family,
      label: `${group.family}: ${group.screens.map(screenName).join(", ")}`,
      differs: `${group.screens.length} screen(s) draw it`,
    })),
  };
  const saved = decisions[question.key];
  if (saved && openQuestions([question], decisions).length === 0 && "choice" in saved.answer) {
    return { family: saved.answer.choice, source: "decisions file" };
  }
  if (!interactive) return { question };
  print(`${path.basename(inputs.profile!)} offers ${screens.length} screen(s).`);
  await ask([question], decisions, decisionsFile, io);
  const answered = decisions[question.key];
  if (!answered || !("choice" in answered.answer)) return { question };
  return { family: answered.answer.choice, source: "decisions file" };
}

async function ask(questions: Question[], decisions: Decisions, decisionsFile: string, io: PromptIo | undefined): Promise<void> {
  const terminal = io ? undefined : terminalIo();
  try {
    await askQuestions(questions, decisions, io ?? terminal!, (latest) => writeDecisions(decisionsFile, latest));
  } finally {
    terminal?.close();
  }
}

function reportInputs(conversion: Conversion, inputs: Inputs, chosen: ChosenFamily): void {
  const lines: string[] = [];
  if (inputs.profile) lines.push(`Profile: ${inputs.profile}`);
  lines.push(`Tags.txt: ${inputs.tags.path} (${inputs.tags.source})`);
  lines.push(inputs.esSettings ? `General settings: ${inputs.esSettings.path} (${inputs.esSettings.source})` : "General settings: none, so the UK AC values");
  lines.push(inputs.symbology ? `Symbology: ${inputs.symbology.path} (${inputs.symbology.source})` : "Symbology: none, so no colours are converted");
  lines.push(`Tag family: ${chosen.family} (${chosen.source}${chosen.asr ? ` ${chosen.asr}` : ""})`);
  conversion.report.unshift(...lines.map((text) => ({ section: "note" as const, text: `Input ${text}` })));
}

// A copy of the vAcc's labels.json with only airborne replaced; the ground section and every other key survive.
function intoExisting(file: string, conversion: Conversion): string {
  const output = replaceAirborne(fs.readFileSync(file, "utf-8"), conversion.section);
  if (!validateLabels(JSON.parse(output))) {
    throw new Error(`${file} with the converted airborne section does not validate against labels.schema.json: ${JSON.stringify(validateLabels.errors)}`);
  }
  conversion.report.push({ section: "note", text: `Written into a copy of ${file}: only the value of airborne is replaced; every other key, the ground section included, keeps its text` });
  return output;
}

function airborneAlone(familyName: string, conversion: Conversion): string {
  if (!validateSection(conversion.section)) {
    throw new Error(`the airborne section for ${familyName} does not validate against labels.schema.json: ${JSON.stringify(validateSection.errors)}`);
  }
  conversion.report.push({ section: "note", text: "Written as the airborne section alone: the ground section and the root keys come from the vAcc's existing labels.json (or run with --into)" });
  return `${JSON.stringify(conversion.section, null, 2)}\n`;
}

export async function convertTagsCommand(options: ConvertTagsOptions): Promise<void> {
  try {
    const result = await convertTags(options);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
