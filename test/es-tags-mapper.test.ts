import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv";

import { Decisions, HIDDEN_TOGGLE_GROUP, answers, convertFamily, formatReportMarkdown, openQuestions, planQuestions } from "../src/commands/es-tags/mapper";
import { LABELS_SCHEMA } from "../src/commands/es-tags/tables";
import { TagFamily, findFamily, parseTagsFile } from "../src/commands/es-tags/tags-file";

const fixtures = path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags");
const family = (): TagFamily => findFamily(parseTagsFile(fs.readFileSync(path.join(fixtures, "Tags.txt"), "latin1")), "Fixture");
const decisions = (): Decisions => JSON.parse(fs.readFileSync(path.join(fixtures, "decisions.json"), "utf-8")).decisions;
const validate = new Ajv({ allErrors: true, strict: false }).compile(LABELS_SCHEMA);

type Variant = { description: string; detailed?: boolean; applyWhen?: unknown; applyToAttentionStates?: string[]; rows: Record<string, unknown>[][] };
const airborne = (labels: Record<string, unknown>): Variant[] => (labels.airborne as { labels: Variant[] }).labels;
const ground = (labels: Record<string, unknown>): Variant[] => (labels.ground as { labels: Variant[] }).labels;
const variant = (labels: Record<string, unknown>, description: string): Variant => {
  const found = airborne(labels).find((candidate) => candidate.description === description);
  assert.ok(found, description);
  return found;
};

test("the fixture family converts to the golden draft and report", () => {
  const fam = family();
  const conversion = convertFamily(fam, planQuestions(fam), decisions());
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

test("the draft validates against labels.schema.json", () => {
  const fam = family();
  const { labels } = convertFamily(fam, planQuestions(fam), decisions());
  assert.ok(validate(labels), JSON.stringify(validate.errors, null, 2));
});

test("a family with a question undecided is refused, naming it", () => {
  const fam = family();
  const partial = decisions();
  delete partial["item|EuroScope|4"];
  assert.throws(() => convertFamily(fam, planQuestions(fam), partial), /1 question\(s\) are not decided: item\|EuroScope\|4/);
});

test("a decision given for another name is no answer, so a renamed table entry is asked again", () => {
  const fam = family();
  const stale = decisions();
  stale["item|EuroScope|4"] = { ...stale["item|EuroScope|4"], name: "EuroScope item 4: Something else" };
  assert.deepEqual(openQuestions(planQuestions(fam), stale).map((question) => question.key), ["item|EuroScope|4"]);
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
  const fam = family();
  const { labels } = convertFamily(fam, planQuestions(fam), decisions());
  const untagged = variant(labels, "Fixture: Correlated A+C mode, untagged (slot 0)");
  assert.deepEqual(
    untagged.rows.map((row) => row.map((item) => item.itemName)),
    [["callsign", "sectorExitLevel", "text"], ["scratchpad", "text"]],
  );
});

test("an EuroScope separator, the clicks and a hidden item's toggle group land on the rendered items", () => {
  const fam = family();
  const { labels } = convertFamily(fam, planQuestions(fam), decisions());
  const [first, second] = variant(labels, "Fixture: Correlated A+C mode, untagged (slot 0)").rows;
  assert.deepEqual(first[0], { itemName: "callsign", leftClick: "triggerScratchpad", rightClick: "cfl" });
  assert.deepEqual(first[1], { itemName: "sectorExitLevel", separatorBefore: true, format: "flightLevel", leftClick: "coordinationMenu" });
  assert.deepEqual(first[2], { itemName: "text", separatorBefore: true, value: "A:B" });
  assert.deepEqual(second[1], { itemName: "text", separatorBefore: true, value: "MYS" });
  const detailed = variant(labels, "Fixture: Correlated A+C mode, detailed (slot 2)");
  assert.deepEqual(detailed.rows[1][2], { itemName: "sectorIndicator", separatorBefore: true });
});

test("the tagging level decision becomes the attention states of the Untagged and Tagged variants", () => {
  const fam = family();
  const { labels } = convertFamily(fam, planQuestions(fam), decisions());
  assert.deepEqual(variant(labels, "Fixture: Correlated S mode, untagged (slot 4)").applyToAttentionStates, ["kUnconcerned", "kNotified", "kIntruder", "kConcerned"]);
  assert.deepEqual(variant(labels, "Fixture: Correlated S mode, tagged (slot 16)").applyToAttentionStates, ["kIncomingTransfer", "kAssumed", "kOutgoingTransfer"]);
  assert.equal(variant(labels, "Fixture: Correlated S mode, detailed (slot 17)").detailed, true);

  const concerned = { ...decisions(), "level|untagged-tagged": { name: "tagging levels Untagged and Tagged", answer: { choice: "untagged-only" as const } } };
  const untaggedOnly = convertFamily(fam, planQuestions(fam), concerned).labels;
  assert.equal(variant(untaggedOnly, "Fixture: Correlated S mode, untagged (slot 4)").applyToAttentionStates, undefined);
  assert.ok(!airborne(untaggedOnly).some((candidate) => candidate.description === "Fixture: Correlated S mode, tagged (slot 16)"));
});

test("an unidentified track has no Tagged level, and its Untagged rows serve every attention state", () => {
  const fam = family();
  const { labels, report } = convertFamily(fam, planQuestions(fam), decisions());
  const descriptions = airborne(labels).map((candidate) => candidate.description);
  for (const slot of [8, 11, 14]) assert.ok(!descriptions.some((description) => description.endsWith(`(slot ${slot})`)), `slot ${slot}`);
  assert.equal(variant(labels, "Fixture: Uncorrelated A+C mode, untagged (slot 10)").applyToAttentionStates, undefined);
  assert.ok(report.some((line) => line.text === "Fixture: Uncorrelated S mode, tagged (slot 14) is never shown, because EuroScope cannot tag an unidentified track up"));
});

test("the radar types select by catalog keys only, and the flight plan track sits first so a coasting track takes it", () => {
  const fam = family();
  const { labels } = convertFamily(fam, planQuestions(fam), decisions());
  const list = airborne(labels);
  assert.deepEqual(list[0].applyWhen, ["==", "correlationState", "3"]);
  assert.deepEqual(variant(labels, "Fixture: Primary only, untagged (slot 3)").applyWhen, ["==", "correlationState", "0"]);
  assert.deepEqual(variant(labels, "Fixture: Correlated S mode, untagged (slot 4)").applyWhen, ["AND", [["in", "correlationState", "2 3"], ["in", "surveillanceCapability", "3 4"]]]);
  assert.ok(!/"\$(?!schema")/.test(JSON.stringify(labels)), "no package expression is named");
});

test("a ground type kept goes to the ground section ahead of the airborne variants; one left out is reported", () => {
  const fam = family();
  const { labels, report } = convertFamily(fam, planQuestions(fam), decisions());
  const groundList = ground(labels);
  assert.equal(groundList[0].description, "Fixture: Ground S mode, detailed (slot 21)");
  assert.equal(groundList.length, 3 + airborne(labels).length);
  assert.ok(report.some((line) => line.text === "Fixture: Ground no radar left out; aircraft on the ground take the airborne tags"));
});

test("with hidden items left out, each is reported where it sat; kept in a toggle group, each carries it", () => {
  const fam = family();
  const leftOut = { ...decisions(), "option|default-hidden": { name: "items hidden by default", answer: { choice: "leave-out" as const } } };
  const { report } = convertFamily(fam, planQuestions(fam), leftOut);
  assert.ok(report.some((line) => line.text === "Fixture, Correlated A+C mode, untagged, row 2: UK Controller Plugin item 101: Intention Code is hidden by default and left out"));

  const keptChoice = { ...decisions(), "item|UK Controller Plugin|101": { name: "UK Controller Plugin item 101: Intention Code", answer: { use: [{ itemName: "firExitPoint" }] } } };
  const kept = convertFamily(fam, planQuestions(fam), keptChoice).labels;
  const row = variant(kept, "Fixture: Correlated A+C mode, untagged (slot 0)").rows[1];
  assert.deepEqual(row[0], { itemName: "firExitPoint", separatorBefore: true, toggleGroup: HIDDEN_TOGGLE_GROUP });
});

test("what is not carried is reported: minimum positions, user colours, left-out items and functions", () => {
  const fam = family();
  const texts = convertFamily(fam, planQuestions(fam), decisions()).report.map((line) => line.text);
  assert.ok(texts.includes("Fixture, Correlated A+C mode, tagged, row 2: EuroScope item 20: Temporary altitude starts at column 4 at the earliest; NeoRadar has no minimum position"));
  assert.ok(texts.includes("Fixture, Correlated A+C mode, untagged, row 1: EuroScope item 52: Sector exit level is coloured in user colour 3; a catalog-only labels.json cannot say that, a package rule can"));
  assert.ok(texts.includes("EuroScope function 6: Toggle next sector ID/freq display: left out; it does: Swaps the sector indicator between the controller ID and the frequency"));
  assert.ok(texts.includes("EuroScope item 52: Sector exit level: sectorExitLevel (format \"flightLevel\") (exact table)"));
});
