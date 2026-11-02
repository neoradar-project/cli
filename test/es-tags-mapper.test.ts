import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Ajv from "ajv";

import { Decisions, answers, convertFamily, formatReportMarkdown, openQuestions, planQuestions } from "../src/commands/es-tags/mapper";
import { DEFAULT_SOURCE, Structure, defaultSettings, defaultStructure, readEsSettings } from "../src/commands/es-tags/structure";
import { LABELS_SCHEMA } from "../src/commands/es-tags/tables";
import { TagFamily, findFamily, parseTagsFile } from "../src/commands/es-tags/tags-file";

const fixtures = path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags");
const family = (): TagFamily => findFamily(parseTagsFile(fs.readFileSync(path.join(fixtures, "Tags.txt"), "latin1")), "Fixture");
const decisions = (): Decisions => JSON.parse(fs.readFileSync(path.join(fixtures, "decisions.json"), "utf-8")).decisions;
const validate = new Ajv({ allErrors: true, strict: false }).compile(LABELS_SCHEMA);

type Variant = { description: string; detailed?: boolean; applyWhen?: unknown; applyToAttentionStates?: string[]; rows: Record<string, unknown>[][] };
type Labels = Record<string, unknown>;
const airborne = (labels: Labels): Variant[] => (labels.airborne as { labels: Variant[] }).labels;
const ground = (labels: Labels): Variant[] => (labels.ground as { labels: Variant[] }).labels;
const descriptions = (labels: Labels): string[] => airborne(labels).map((candidate) => candidate.description);
const variant = (labels: Labels, description: string): Variant => {
  const found = airborne(labels).find((candidate) => candidate.description === description);
  assert.ok(found, description);
  return found;
};

function convert(structure: Structure = defaultStructure(), given: Decisions = decisions()) {
  const fam = family();
  return convertFamily(fam, planQuestions(fam, structure), given, structure);
}

const withSettings = (changes: Partial<ReturnType<typeof defaultSettings>>): Structure => ({ ...defaultStructure(), settings: { ...defaultSettings(), ...changes } });

test("the fixture family converts to the golden draft and report", () => {
  const fam = family();
  const conversion = convert();
  const labels = `${JSON.stringify(conversion.labels, null, 2)}\n`;
  const report = formatReportMarkdown(fam, conversion, "Tags.txt");
  const goldenLabels = path.join(fixtures, "Fixture.labels.json");
  const goldenReport = path.join(fixtures, "Fixture.report.md");
  if (process.env.NEORADAR_UPDATE_ES_TAGS_GOLDEN === "1") {
    fs.writeFileSync(goldenLabels, labels);
    fs.writeFileSync(goldenReport, report);
  }
  // A core.autocrlf checkout writes the golden files with CRLF; the converter writes LF.
  assert.equal(labels, fs.readFileSync(goldenLabels, "utf-8").replace(/\r\n/g, "\n"));
  assert.equal(report, fs.readFileSync(goldenReport, "utf-8").replace(/\r\n/g, "\n"));
});

test("the draft validates against labels.schema.json on a radar screen, a ground screen and one with no radar", () => {
  for (const structure of [defaultStructure(), { ...defaultStructure(), screen: "ground" as const }, { ...defaultStructure(), screen: "ground" as const, noRadar: true }]) {
    const { labels } = convert(structure);
    assert.ok(validate(labels), JSON.stringify(validate.errors, null, 2));
  }
});

test("TagTypesAndLevels_AreNeverAsked: only items and click functions are questions", () => {
  for (const structure of [defaultStructure(), { ...defaultStructure(), screen: "ground" as const }]) {
    for (const question of planQuestions(family(), structure)) assert.ok(question.kind === "item" || question.kind === "function", question.key);
  }
});

test("SavedTagTypeAndLevelAnswers_AreIgnored_WithOneNote", () => {
  const notes = convert().report.filter((line) => line.text.startsWith("The decisions file's answers for"));
  assert.deepEqual(notes.map((line) => line.text), [
    "The decisions file's answers for level|untagged-tagged, option|default-hidden, tagType|5, tagType|6, tagType|7 are ignored: tag types, tagging levels and default-hidden items follow the fixed rule",
  ]);
});

test("FlightPlanTrack_IsAlwaysLeftOut, with one line in the report", () => {
  const { labels, report } = convert();
  assert.ok(!descriptions(labels).some((description) => description.includes("Flight plan track")));
  assert.ok(report.some((line) => line.text === "Fixture: Flight plan track left out: NeoRadar draws no flight-plan-only track"));
});

test("RadarScreen_LeavesOutTheGroundTypes_AndTheGroundSectionRepeatsTheAirborneVariants", () => {
  const { labels } = convert();
  assert.ok(!descriptions(labels).some((description) => description.includes("Ground")));
  assert.deepEqual(ground(labels), airborne(labels));
  assert.deepEqual(variant(labels, "Fixture: Primary only, untagged (slot 3)").applyWhen, ["==", "correlationState", "0"]);
  assert.deepEqual(variant(labels, "Fixture: Correlated S mode, untagged (slot 4)").applyWhen, ["AND", [["in", "correlationState", "2 3"], ["in", "surveillanceCapability", "3 4"]]]);
  assert.ok(!/"\$(?!schema")/.test(JSON.stringify(labels)), "no package expression is named");
});

test("GroundScreen_GroundSMode_SuppliesBothSections, for every aircraft", () => {
  const { labels, report } = convert({ ...defaultStructure(), screen: "ground" });
  assert.deepEqual(descriptions(labels), ["Fixture: Ground S mode, detailed (slot 21)", "Fixture: Ground S mode, tagged (slot 20)", "Fixture: Ground S mode, untagged (slot 6)"]);
  assert.deepEqual(ground(labels), airborne(labels));
  assert.ok(airborne(labels).every((candidate) => candidate.applyWhen === undefined));
  assert.ok(report.some((line) => line.text === "Fixture: Ground no radar left out: the screen has radar (no --no-radar)"));
});

test("GroundScreenWithNoRadar_UsesGroundNoRadar", () => {
  const { labels } = convert({ ...defaultStructure(), screen: "ground", noRadar: true });
  assert.deepEqual(descriptions(labels), ["Fixture: Ground no radar, detailed (slot 23)", "Fixture: Ground no radar, tagged (slot 22)", "Fixture: Ground no radar, untagged (slot 7)"]);
  assert.deepEqual(airborne(labels)[2].rows, [[{ itemName: "callsign", truncate: [0, 3] }, { itemName: "acShortType", separatorBefore: true }]]);
});

test("the default levels: Untagged the four states that are not assumed, Tagged the three assumed ones, Detailed every state", () => {
  const { labels } = convert();
  assert.deepEqual(variant(labels, "Fixture: Correlated S mode, untagged (slot 4)").applyToAttentionStates, ["kUnconcerned", "kNotified", "kIntruder", "kConcerned"]);
  assert.deepEqual(variant(labels, "Fixture: Correlated S mode, tagged (slot 16)").applyToAttentionStates, ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer"]);
  const detailed = variant(labels, "Fixture: Correlated S mode, detailed (slot 17)");
  assert.equal(detailed.detailed, true);
  assert.equal(detailed.applyToAttentionStates, undefined);
});

test("an unidentified track has no Tagged level, and its Untagged rows serve every attention state", () => {
  const { labels, report } = convert();
  for (const slot of [8, 11, 14]) assert.ok(!descriptions(labels).some((description) => description.endsWith(`(slot ${slot})`)), `slot ${slot}`);
  assert.equal(variant(labels, "Fixture: Uncorrelated A+C mode, untagged (slot 10)").applyToAttentionStates, undefined);
  assert.ok(report.some((line) => line.text === "Fixture: Uncorrelated S mode, tagged (slot 14) is never shown: EuroScope cannot tag an unidentified track up"));
});

test("ConcernedTagDownNotAllowed_MovesNotifiedAndConcernedToTagged, and leaves an intruder Untagged", () => {
  const { labels } = convert(withSettings({ allowConcernedTagDown: false }));
  assert.deepEqual(variant(labels, "Fixture: Correlated A+C mode, untagged (slot 0)").applyToAttentionStates, ["kUnconcerned", "kIntruder"]);
  assert.deepEqual(variant(labels, "Fixture: Correlated A+C mode, tagged (slot 1)").applyToAttentionStates, ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer", "kNotified", "kConcerned"]);
});

test("CorrelatedTagDownNotAllowed_TagsEveryCorrelatedFlight, so its Untagged level is never shown", () => {
  const { labels, report } = convert(withSettings({ allowCorrelatedTagDown: false }));
  assert.ok(!descriptions(labels).includes("Fixture: Correlated A+C mode, untagged (slot 0)"));
  assert.equal(variant(labels, "Fixture: Correlated A+C mode, tagged (slot 1)").applyToAttentionStates!.length, 7);
  assert.ok(report.some((line) => line.text === "Fixture: Correlated A+C mode, untagged (slot 0) is never shown: m_AllowCorrelatedTAGDown is 0, so every correlated flight is Tagged"));
});

test("DetailedOverUntaggedOff_LimitsDetailedToTheTaggedStates, and drops an unidentified track's detailed tag", () => {
  const { labels } = convert(withSettings({ showDetailedOverUntagged: false }));
  assert.deepEqual(variant(labels, "Fixture: Correlated A+C mode, detailed (slot 2)").applyToAttentionStates, ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer"]);
  assert.ok(!descriptions(labels).includes("Fixture: Uncorrelated A+C mode, detailed (slot 12)"));
});

test("AssumedTagDownAllowed_StillTagsAnAssumedFlight", () => {
  assert.deepEqual(convert(withSettings({ allowAssumedTagDown: true })).labels, convert().labels);
});

test("the four options are read from a General settings file with their lines, and the report says which values were used", () => {
  const file = path.join(fixtures, "General.txt");
  const settings = readEsSettings(file);
  assert.deepEqual(
    { assumed: settings.allowAssumedTagDown, concerned: settings.allowConcernedTagDown, correlated: settings.allowCorrelatedTagDown, detailed: settings.showDetailedOverUntagged },
    { assumed: true, concerned: false, correlated: true, detailed: false },
  );
  assert.equal(settings.sources.allowConcernedTagDown, `${file} line 2`);
  assert.equal(settings.sources.allowCorrelatedTagDown, DEFAULT_SOURCE);
  const texts = convert({ ...defaultStructure(), settings }).report.map((line) => line.text);
  assert.ok(texts.includes(`EuroScope option m_AllowConcernedACTagDown: 0 (${file} line 2)`));
  assert.ok(texts.includes(`EuroScope option m_AllowCorrelatedTAGDown: 1 (${DEFAULT_SOURCE})`));
});

test("a settings value other than 0 or 1 is refused with its line", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-es-settings-")), "General.txt");
  fs.writeFileSync(file, "m_ShowDetailedOverUntagged:yes\n");
  assert.throws(() => readEsSettings(file), /line 1: m_ShowDetailedOverUntagged is yes, not 0 or 1/);
});

test("DefaultHiddenItems_AreLeftOutOfUntaggedAndTagged_AndNeverAsked there", () => {
  const { labels, report } = convert();
  assert.ok(report.some((line) => line.text === "Fixture, Correlated A+C mode, untagged, row 2: UK Controller Plugin item 101: Intention Code is hidden by default and left out"));
  assert.ok(!planQuestions(family()).some((question) => question.key === "item|UK Controller Plugin|101"));
  assert.ok(!JSON.stringify(labels).includes("toggleGroup"));
});

test("a family with a question undecided is refused, naming it", () => {
  const partial = decisions();
  delete partial["item|EuroScope|4"];
  assert.throws(() => convert(defaultStructure(), partial), /1 question\(s\) are not decided: item\|EuroScope\|4/);
});

test("a decision given for another name is no answer, so a renamed table entry is asked again", () => {
  const stale = decisions();
  stale["item|EuroScope|4"] = { ...stale["item|EuroScope|4"], name: "EuroScope item 4: Something else" };
  assert.deepEqual(openQuestions(planQuestions(family()), stale).map((question) => question.key), ["item|EuroScope|4"]);
});

test("an answer naming no catalog key or no label click is no answer", () => {
  const question = planQuestions(family()).find((candidate) => candidate.key === "item|EuroScope|4")!;
  assert.equal(answers(question, { name: question.name, answer: { use: [{ itemName: "computedAltitud" }] } }), false);
  const click = planQuestions(family()).find((candidate) => candidate.key === "function|TopSky plugin|12")!;
  assert.equal(answers(click, { name: click.name, answer: { action: "focusMetar" } }), false);
});

test("exact items are written without asking: Next line, static text, built-ins and TopSky's dummy markers", () => {
  const keys = planQuestions(family()).map((question) => question.key);
  for (const exact of ["item|EuroScope|0", "item|EuroScope|1", "item|EuroScope|33", "item|EuroScope|52", "item|EuroScope|20", "item|TopSky plugin|72", "item|TopSky plugin|78", "function|EuroScope|29"]) {
    assert.ok(!keys.includes(exact), exact);
  }
});

test("Next line if not empty breaks only a line that has content, and not at all while hidden", () => {
  const untagged = variant(convert().labels, "Fixture: Correlated A+C mode, untagged (slot 0)");
  assert.deepEqual(
    untagged.rows.map((row) => row.map((item) => item.itemName)),
    [["callsign", "sectorExitLevel", "text"], ["scratchpad", "text"]],
  );
});

test("an EuroScope separator and the clicks land on the rendered items", () => {
  const { labels } = convert();
  const [first, second] = variant(labels, "Fixture: Correlated A+C mode, untagged (slot 0)").rows;
  assert.deepEqual(first[0], { itemName: "callsign", leftClick: "triggerScratchpad", rightClick: "cfl" });
  assert.deepEqual(first[1], { itemName: "sectorExitLevel", separatorBefore: true, format: "flightLevel", leftClick: "coordinationMenu" });
  assert.deepEqual(first[2], { itemName: "text", separatorBefore: true, value: "A:B" });
  assert.deepEqual(second[1], { itemName: "text", separatorBefore: true, value: "MYS" });
  assert.deepEqual(variant(labels, "Fixture: Correlated A+C mode, detailed (slot 2)").rows[1][2], { itemName: "sectorIndicator", separatorBefore: true });
});

test("what is not carried is reported: minimum positions, user colours, left-out items and functions", () => {
  const texts = convert().report.map((line) => line.text);
  assert.ok(texts.includes("Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position"));
  assert.ok(texts.includes("Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can"));
  assert.ok(texts.includes("EuroScope function 6: Toggle next sector ID/freq display: left out; it does: Swaps the sector indicator between the controller ID and the frequency"));
  assert.ok(texts.includes('EuroScope item 52: Sector exit level: sectorExitLevel (format "flightLevel") (exact table)'));
});
