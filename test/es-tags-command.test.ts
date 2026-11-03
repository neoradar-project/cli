import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { convertTags } from "../src/commands/convert-tags";
import { readDecisions, writeDecisions } from "../src/commands/es-tags/decisions";
import { planQuestions } from "../src/commands/es-tags/mapper";
import { PromptIo, parseReply } from "../src/commands/es-tags/prompt";
import { findFamily, parseTagsFile } from "../src/commands/es-tags/tags-file";

const fixtures = path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags");
const tagsFile = path.join(fixtures, "Tags.txt");
const lf = (file: string): string => fs.readFileSync(file, "utf-8").replace(/\r\n/g, "\n");

function inTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-es-tags-"));
  return run(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

const files = (dir: string) => ({
  out: path.join(dir, "out", "Fixture.airborne.json"),
  report: path.join(dir, "out", "Fixture.report.md"),
  decisions: path.join(dir, "decisions.json"),
  questions: path.join(dir, "Fixture.questions.md"),
});

// Replies in order; the test fails if more are asked for than given.
function scripted(replies: string[]): PromptIo & { printed: string[]; asked: () => number } {
  const printed: string[] = [];
  let next = 0;
  return {
    ask: async () => {
      assert.ok(next < replies.length, `asked a reply past the ${replies.length} scripted`);
      return replies[next++];
    },
    print: (text) => printed.push(text),
    printed,
    asked: () => next,
  };
}

const neverAsks: PromptIo = {
  ask: async () => assert.fail("asked a question the decisions file answers"),
  print: () => undefined,
};

test("the prompt asks each open question, refuses an unknown name, and saves every answer to the decisions file", () =>
  inTempDir(async (dir) => {
    const paths = files(dir);
    const questions = planQuestions(findFamily(parseTagsFile(fs.readFileSync(tagsFile, "latin1")), "Fixture"));
    // The fixture's 8 questions, in planning order: one refused name and one blank line along the way.
    const replies = ["1", "calsign", "callsign", "1", 'text:"MYS"', "0", "", "1", "1", "0"];
    const io = scripted(replies);
    const result = await convertTags({ tags: tagsFile, family: "Fixture", ...paths }, io);
    assert.equal(result.ok, true);
    assert.equal(io.asked(), replies.length);
    assert.ok(io.printed.some((line) => line.includes("calsign is not a catalog item name")));

    const saved = readDecisions(paths.decisions);
    assert.equal(Object.keys(saved).length, questions.length);
    assert.deepEqual(saved["item|TopSky plugin|22"], { name: "TopSky plugin item 22: CALLSIGN", answer: { use: [{ itemName: "callsign" }] } });
    assert.deepEqual(saved["item|Mystery Plugin|7"].answer, { text: "MYS" });
    assert.deepEqual(saved["function|TopSky plugin|12"].answer, { action: "cfl" });
    assert.ok(!Object.keys(saved).some((key) => /^(tagType|level|option)\|/.test(key)), "no structural question is asked");
    assert.ok(fs.existsSync(paths.out) && fs.existsSync(paths.report));
  }));

test("a rerun with the decisions file asks nothing and writes the same airborne section", () =>
  inTempDir(async (dir) => {
    const paths = files(dir);
    fs.copyFileSync(path.join(fixtures, "decisions.json"), paths.decisions);
    const result = await convertTags({ tags: tagsFile, family: "Fixture", ...paths }, neverAsks);
    assert.equal(result.ok, true);
    assert.equal(lf(paths.out), lf(path.join(fixtures, "Fixture.airborne.json")));
    const golden = lf(path.join(fixtures, "Fixture.report.md"));
    const between = (text: string) => text.slice(text.indexOf("## Decisions"), text.indexOf("## Notes"));
    assert.equal(between(lf(paths.report)), between(golden));
    assert.ok(lf(paths.report).includes("Written as the airborne section alone: the ground section and the root keys come from the vAcc's existing labels.json (or run with --into)"));
  }));

test("a run told not to ask fails on an open question, lists it and writes no draft", () =>
  inTempDir(async (dir) => {
    const paths = files(dir);
    const decisions = readDecisions(path.join(fixtures, "decisions.json"));
    delete decisions["item|TopSky plugin|43"];
    writeDecisions(paths.decisions, decisions);
    const io = scripted([]);
    const result = await convertTags({ tags: tagsFile, family: "Fixture", yes: true, ...paths }, io);
    assert.equal(result.ok, false);
    assert.deepEqual(result.open, ["item|TopSky plugin|43"]);
    assert.ok(!fs.existsSync(paths.out), "no draft");
    const listed = fs.readFileSync(paths.questions, "utf-8");
    assert.ok(listed.includes("## 1. TopSky plugin item 43: CFL (Cleared Flight Level)"));
    assert.ok(listed.includes('1. `clearedFlightLevel (format "altitude", placeholder "CFL")`: an approach clearance shows its code 1 or 2'));
    assert.ok(io.printed.some((line) => line.includes("item|TopSky plugin|43")));
  }));

test("stopping part way keeps the answers given and writes no draft", () =>
  inTempDir(async (dir) => {
    const paths = files(dir);
    const result = await convertTags({ tags: tagsFile, family: "Fixture", ...paths }, scripted(["1", "q"]));
    assert.equal(result.ok, false);
    assert.deepEqual(Object.keys(readDecisions(paths.decisions)), ["item|EuroScope|4"]);
    assert.ok(!fs.existsSync(paths.out));
  }));

test("a reply is an option number, 0 to leave out, a catalog name or text for an item, a click name for a function", () => {
  const questions = planQuestions(findFamily(parseTagsFile(fs.readFileSync(tagsFile, "latin1")), "Fixture"));
  const item = questions.find((question) => question.key === "item|EuroScope|4")!;
  const fn = questions.find((question) => question.key === "function|TopSky plugin|12")!;
  assert.deepEqual(parseReply(item, "1"), { answer: { use: [{ itemName: "computedAltitude", format: "altitude" }] } });
  assert.deepEqual(parseReply(item, "0"), { answer: { leaveOut: true } });
  assert.deepEqual(parseReply(item, "pressureAltitude"), { answer: { use: [{ itemName: "pressureAltitude" }] } });
  assert.deepEqual(parseReply(item, "text:FL"), { answer: { text: "FL" } });
  assert.match((parseReply(item, "9") as { refused: string }).refused, /not one of the options/);
  assert.deepEqual(parseReply(fn, "triggerCFL"), { answer: { action: "triggerCFL" } });
  assert.match((parseReply(fn, "focusMetar") as { refused: string }).refused, /not a click action a radar label takes/);
  assert.deepEqual(parseReply(fn, "0"), { answer: { leaveOut: true } });
});

test("a decisions file that is not one is refused, never read as empty", () =>
  inTempDir(async (dir) => {
    const file = path.join(dir, "decisions.json");
    fs.writeFileSync(file, JSON.stringify({ decisions: {} }));
    assert.throws(() => readDecisions(file), /is not a neoradar-es-tags-decisions file of version 1/);
    fs.writeFileSync(file, JSON.stringify({ format: "neoradar-es-tags-decisions", formatVersion: 1, decisions: { "item|EuroScope|4": { name: "x", answer: { maybe: 1 } } } }));
    assert.throws(() => readDecisions(file), /item\|EuroScope\|4 has no answer of the form/);
    fs.writeFileSync(file, "{ nope");
    assert.throws(() => readDecisions(file), /is not readable JSON/);
  }));

test("IntoExisting_ReplacesOnlyAirborne_AndKeepsTheGroundSectionAndEveryOtherKeyAsWritten", () =>
  inTempDir(async (dir) => {
    const paths = { ...files(dir), out: path.join(dir, "labels.json") };
    fs.copyFileSync(path.join(fixtures, "decisions.json"), paths.decisions);
    const existingFile = path.join(fixtures, "existing.labels.json");
    const existing = lf(existingFile);
    const result = await convertTags({ tags: tagsFile, family: "Fixture", into: existingFile, ...paths }, neverAsks);
    assert.equal(result.ok, true);
    const written = lf(paths.out);
    const before = existing.slice(0, existing.indexOf('"airborne": ') + '"airborne": '.length);
    const after = existing.slice(existing.indexOf('\n    "altitudeFormat"') - 1);
    assert.ok(written.startsWith(before), "everything before airborne is unchanged");
    assert.ok(written.endsWith(after), "everything after airborne is unchanged");
    assert.deepEqual(JSON.parse(written).airborne, JSON.parse(lf(path.join(fixtures, "Fixture.airborne.json"))));
    assert.deepEqual(JSON.parse(written).ground, JSON.parse(existing).ground);
    assert.ok(lf(paths.report).includes("only the value of airborne is replaced"));
  }));

test("a labels.json to convert into that the schema refuses afterwards is refused, and nothing is written", () =>
  inTempDir(async (dir) => {
    const paths = files(dir);
    fs.copyFileSync(path.join(fixtures, "decisions.json"), paths.decisions);
    const into = path.join(dir, "no-ground.labels.json");
    fs.writeFileSync(into, JSON.stringify({ airborne: { labels: [] } }, null, 2));
    await assert.rejects(convertTags({ tags: tagsFile, family: "Fixture", into, ...paths }, neverAsks), /does not validate against labels.schema.json/);
    assert.ok(!fs.existsSync(paths.out));
  }));

test("a labels.json with no airborne key gets one, last, and keeps the rest as written", () => {
  const { replaceAirborne } = require("../src/commands/es-tags/into") as typeof import("../src/commands/es-tags/into");
  const text = '{\n  "ground": { "labels": [] }\n}\n';
  const written = replaceAirborne(text, { labels: [] });
  assert.equal(written, '{\n  "ground": { "labels": [] },\n  "airborne": {\n    "labels": []\n  }\n}\n');
});

test("ANestedAirborneKey_InsideAnotherSection_IsLeftAlone_OnlyTheTopLevelOneIsReplaced", () => {
  const { replaceAirborne } = require("../src/commands/es-tags/into") as typeof import("../src/commands/es-tags/into");
  const text = '{\n  "ground": { "airborne": { "kept": true } },\n  "airborne": { "old": true }\n}\n';
  const written = replaceAirborne(text, { labels: [] });
  assert.equal(written, '{\n  "ground": { "airborne": { "kept": true } },\n  "airborne": {\n    "labels": []\n  }\n}\n');
  const nestedOnly = replaceAirborne('{\n  "ground": { "airborne": { "kept": true } }\n}\n', { labels: [] });
  assert.deepEqual(JSON.parse(nestedOnly), { ground: { airborne: { kept: true } }, airborne: { labels: [] } });
});
