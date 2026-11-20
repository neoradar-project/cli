import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv";
import { Color } from "sector-file-tools";

import { COLOUR_KEYS, colourQuestions, colourRendered, colourStyleVariants, newColourContext } from "../src/commands/es-tags/colours";
import { Decisions, convertFamily, formatReportMarkdown, openQuestions, planQuestions } from "../src/commands/es-tags/mapper";
import { EsSettings, Structure, defaultSettings } from "../src/commands/es-tags/structure";
import { colorrefToRgb, parseSymbology } from "../src/commands/es-tags/symbology";
import { LABELS_SCHEMA } from "../src/commands/es-tags/tables";
import { TagItemLine, TagSlot, findFamily, parseTagsFile } from "../src/commands/es-tags/tags-file";

const fixtures = path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags");
const symbologyFile = path.join(fixtures, "Symbology.txt");
const symbology = () => parseSymbology(symbologyFile);
const family = () => findFamily(parseTagsFile(fs.readFileSync(path.join(fixtures, "Tags.txt"), "latin1")), "Fixture");
const itemDecisions = (): Decisions => JSON.parse(fs.readFileSync(path.join(fixtures, "decisions.json"), "utf-8")).decisions;
const choose = (key: string, name: string, choice: string) => ({ [key]: { name, answer: { choice } } });
const colourDecisions = (): Decisions => ({
  ...itemDecisions(),
  ...choose(COLOUR_KEYS.redundant, "the Datablock colour redundant", "outgoing-transfer"),
  ...choose(COLOUR_KEYS.intruder, "the colour of the kIntruder attention state", "non-concerned"),
  ...choose(COLOUR_KEYS.coordination, "the Datablock coordination colours", "by-negotiation"),
  ...choose(COLOUR_KEYS.leaderConcerned, "the leader line colour of kNotified and kConcerned", "notified"),
});
const settings = (changes: Partial<EsSettings> = {}): EsSettings => ({ ...defaultSettings(), ...changes });
const structure = (changes: Partial<EsSettings> = {}): Structure => ({ settings: settings(changes), symbology: symbology() });

function slot(tagType = 3): TagSlot {
  return { line: 1, slot: 0, tagType, level: "untagged", primaryIndex: 0, primaryLine: 0, items: [] };
}
function item(itemId: number, colourMode = 0, itemPlugin = ""): TagItemLine {
  return { line: 1, itemId, text: "", primary: false, separatorBefore: false, leftFunction: 0, rightFunction: 0, itemPlugin, minimumPosition: 0, defaultVisible: true, leftFunctionPlugin: "", rightFunctionPlugin: "", colourMode };
}
const context = (choices: Record<string, string> = {}, changes: Partial<EsSettings> = {}) => newColourContext(symbology(), settings(changes), (key) => choices[key]);

test("a Datablock colour is a COLORREF, 0x00BBGGRR, decoded by the same helper the SCT colour defines use", () => {
  assert.deepEqual(colorrefToRgb(0x0000ff), [255, 0, 0]);
  assert.deepEqual(colorrefToRgb(0xff0000), [0, 0, 255]);
  assert.deepEqual(colorrefToRgb(5103867), [...Color.withNameAndValue("x", 5103867).toRGB()]);
  const notified = symbology().datablock.get("notified")!;
  assert.deepEqual({ rgb: notified.rgb, size: notified.size, weight: notified.lineWeight, style: notified.lineStyle, align: notified.textAlign, line: notified.line }, { rgb: [255, 255, 0], size: 3.2, weight: 0, style: 0, align: 7, line: 6 });
  assert.equal(symbology().otherSections.get("Airports"), 1);
});

test("a Datablock line that is not seven fields is refused with its line", () => {
  const file = path.join(fs.mkdtempSync(path.join(require("node:os").tmpdir(), "neoradar-symbology-")), "Symbology.txt");
  fs.writeFileSync(file, "Datablock:notified:65535:3.2\n");
  assert.throws(() => parseSymbology(file), /line 1: a Datablock line has 7 fields, this one 4/);
});

const byState = (variants: Record<string, unknown>[]) => {
  const result: Record<string, { text: unknown; leader: unknown }> = {};
  for (const variant of variants) {
    if (variant.applyWhen !== undefined || !Array.isArray(variant.applyToAttentionStates)) continue;
    for (const state of variant.applyToAttentionStates as string[]) result[state] = { text: variant.textColor, leader: variant.leaderLineColor };
  }
  return result;
};
const grey = [128, 128, 128];
const yellow = [255, 255, 0];
const green = [0, 255, 0];

test("AttentionColours_BecomeOneStyleVariantPerColour, after an unidentified track's non concerned and squawk 7700's emergency", () => {
  const variants = colourStyleVariants(context({ [COLOUR_KEYS.redundant]: "outgoing-transfer" }));
  assert.deepEqual(variants.slice(0, 2).map((variant) => variant.applyWhen), [["in", "correlationState", "0 1"], ["==", "squawk", "7700"]]);
  assert.deepEqual([variants[0].textColor, variants[0].leaderLineColor], [grey, grey]);
  assert.deepEqual([variants[1].textColor, variants[1].leaderLineColor], [[255, 0, 0], [255, 0, 0]]);
  assert.deepEqual(byState(variants), {
    kUnconcerned: { text: grey, leader: grey },
    kNotified: { text: yellow, leader: yellow },
    kConcerned: { text: yellow, leader: yellow },
    kIncomingTransfer: { text: [0, 255, 255], leader: yellow },
    kAssumed: { text: green, leader: green },
    kOutgoingTransfer: { text: [64, 64, 64], leader: [64, 64, 64] },
    kRedundant: { text: [64, 64, 64], leader: [64, 64, 64] },
    kIntruder: { text: grey, leader: grey },
  });
  const last = variants[variants.length - 1];
  assert.deepEqual([last.applyWhen, last.applyToAttentionStates, last.textColor, last.leaderLineColor], [undefined, undefined, grey, grey]);
});

test("LeaderLine_TakesEuroScopesConnectorColour: a handoff to me notified, a handoff from me assumed, never a detailed override", () => {
  const variants = colourStyleVariants(context());
  assert.deepEqual(byState(variants).kIncomingTransfer.leader, yellow);
  assert.deepEqual(byState(variants).kOutgoingTransfer.leader, green);
  assert.ok(variants.every((variant) => variant.leaderLineColor !== undefined && variant.detailedLeaderLineColor === undefined));
});

test("LeaderLineOfNotifiedAndConcerned_IsAsked, and each choice colours the two states", () => {
  assert.ok(colourQuestions(symbology(), settings(), []).some((question) => question.key === COLOUR_KEYS.leaderConcerned));
  assert.deepEqual(byState(colourStyleVariants(context({ [COLOUR_KEYS.leaderConcerned]: "non-concerned" }))).kConcerned.leader, grey);
  const split = byState(colourStyleVariants(context({ [COLOUR_KEYS.leaderConcerned]: "notified-concerned-split" })));
  assert.deepEqual([split.kNotified.leader, split.kConcerned.leader], [grey, yellow]);
});

test("OutgoingTransferLeader_TakesTheRedundantColour_WhenRedundantIsAnsweredOutgoingTransfer, as EuroScope colours states 6 and 7 redundant", () => {
  const answered = byState(colourStyleVariants(context({ [COLOUR_KEYS.redundant]: "outgoing-transfer" }))).kOutgoingTransfer;
  assert.deepEqual([answered.text, answered.leader], [[64, 64, 64], [64, 64, 64]]);
  const left = byState(colourStyleVariants(context({ [COLOUR_KEYS.redundant]: "none" }))).kOutgoingTransfer;
  assert.deepEqual([left.text, left.leader], [green, green]);
});

test("Redundant_TakesTheRedundantDatablockColour_WhateverTheOutgoingTransferAnswer, text and leader line", () => {
  for (const answer of ["outgoing-transfer", "none"]) {
    const redundant = byState(colourStyleVariants(context({ [COLOUR_KEYS.redundant]: answer }))).kRedundant;
    assert.deepEqual([redundant.text, redundant.leader], [[64, 64, 64], [64, 64, 64]]);
  }
});

test("Redundant_WithNoRedundantDatablockColour_HasNoStyleVariantOfItsOwn, so it falls to the catch-all", () => {
  const file = path.join(fs.mkdtempSync(path.join(require("node:os").tmpdir(), "neoradar-symbology-")), "Symbology.txt");
  const lines = fs.readFileSync(symbologyFile, "latin1").split(/[\r\n]+/);
  fs.writeFileSync(file, lines.filter((line) => !line.startsWith("Datablock:redundant:")).join("\n"));
  const without = newColourContext(parseSymbology(file), settings(), () => "none");
  assert.equal(byState(colourStyleVariants(without)).kRedundant, undefined);
  const last = colourStyleVariants(without).at(-1)!;
  assert.equal(last.applyToAttentionStates, undefined);
});

test("Redundant_LeftUnused_GivesAHandoffFromMeTheAssumedColour", () => {
  assert.deepEqual(byState(colourStyleVariants(context({ [COLOUR_KEYS.redundant]: "none" }))).kOutgoingTransfer.text, green);
});

test("Backgrounds_FollowTheGeneralSettings: none on a transparent tag, the detailed background on the hovered tag", () => {
  for (const variant of colourStyleVariants(context())) {
    assert.equal(variant.backgroundColor, undefined);
    assert.deepEqual(variant.detailedBackgroundColor, [0, 0, 128]);
  }
  assert.ok(colourStyleVariants(context({}, { transparentDetailedTagBackground: true })).every((variant) => variant.detailedBackgroundColor === undefined));
});

test("ArrivalDepartureBackgrounds_AreAsked_AndBecomeStyleVariantsWithTheAttentionColours", () => {
  const questions = colourQuestions(symbology(), settings({ useArrDepTagBgColor: true }), []);
  assert.ok(questions.some((question) => question.key === COLOUR_KEYS.arrDepBackground));
  const variants = colourStyleVariants(context({ [COLOUR_KEYS.arrDepBackground]: "my-airports" }, { useArrDepTagBgColor: true }));
  const arrival = variants.filter((variant) => String(variant.description).startsWith("EuroScope: an arrival's tag background"));
  assert.ok(arrival.length > 0);
  for (const variant of arrival) {
    assert.deepEqual(variant.applyWhen, ["==", "isMyArrival", "1"]);
    assert.deepEqual(variant.backgroundColor, [0, 0, 64]);
    assert.ok(variant.leaderLineColor && variant.applyToAttentionStates);
  }
});

test("InexactColours_AreAsked: redundant, kIntruder, the leader of kNotified and kConcerned, the coordination colours; a draft waits for them", () => {
  const keys = planQuestions(family(), structure()).filter((question) => question.kind === "colour").map((question) => question.key);
  assert.deepEqual(keys, [COLOUR_KEYS.redundant, COLOUR_KEYS.intruder, COLOUR_KEYS.leaderConcerned, COLOUR_KEYS.coordination]);
  assert.throws(() => convertFamily(family(), planQuestions(family(), structure()), itemDecisions(), structure()), /4 question\(s\) are not decided: colour\|redundant, colour\|kIntruder, colour\|leader-notified-concerned, colour\|coordination/);
  assert.deepEqual(openQuestions(planQuestions(family(), structure()), colourDecisions()), []);
});

test("UserColours_AreTheItemsColour, with a copy that leaves squawk 7700 to the emergency style variant", () => {
  const rendered = colourRendered(context(), item(19, 3), slot(), [{ itemName: "scratchpad" }], "scratch pad");
  assert.deepEqual(rendered, [
    { itemName: "scratchpad", applyWhen: ["NOT", [["==", "squawk", "7700"]]], color: [255, 255, 255] },
    { itemName: "scratchpad", applyWhen: ["==", "squawk", "7700"] },
  ]);
});

test("InformationColour_IsTheWarningItemsColour; the assigned squawk takes it only while it differs from the code set", () => {
  const dupe = colourRendered(context(), item(27), slot(), [{ itemName: "text", value: "DUPE", applyWhen: ["==", "isDuplicateSquawk", "1"] }], "dupe");
  assert.deepEqual(dupe[0], { itemName: "text", value: "DUPE", applyWhen: ["AND", [["==", "isDuplicateSquawk", "1"], ["NOT", [["==", "squawk", "7700"]]]]], color: [255, 128, 0] });
  const squawk = colourRendered(context(), item(60), slot(), [{ itemName: "assignedSquawk" }], "assigned squawk");
  assert.deepEqual(squawk[0].applyWhen, ["AND", [["==", "squawkMatchesAssigned", "0"], ["NOT", [["==", "squawk", "7700"]]]]]);
  assert.deepEqual(squawk[1].applyWhen, ["OR", [["==", "squawk", "7700"], ["NOT", [["==", "squawkMatchesAssigned", "0"]]]]]);
});

test("CoordinationColours_ColourTheLevelItemByStateAndKind, and the accepted colour goes when EuroScope is told not to use it", () => {
  const level = colourRendered(context({ [COLOUR_KEYS.coordination]: "by-negotiation" }), item(52), slot(), [{ itemName: "sectorExitLevel" }], "exit level");
  assert.deepEqual(level.map((copy) => copy.color), [[0, 128, 255], [255, 0, 128], [0, 128, 0], [128, 0, 0], undefined]);
  assert.deepEqual(level[0].applyWhen, ["AND", [["AND", [["==", "coordinationState", "2"], ["==", "coordinationKind", "1"]]], ["NOT", [["==", "squawk", "7700"]]]]]);
  const noAccepted = colourRendered(context({ [COLOUR_KEYS.coordination]: "by-negotiation" }, { doNotUseAcceptedColor: true }), item(26), slot(), [{ itemName: "sectorIndicator" }], "si");
  assert.deepEqual(noAccepted.map((copy) => copy.color), [[0, 128, 255], [255, 0, 128], [128, 0, 0], undefined]);
});

test("EvenAndOddLevelColours_AreExactWhenTheyAreOneColour, and asked when they differ", () => {
  assert.deepEqual(colourRendered(context(), item(4, 2), slot(), [{ itemName: "computedAltitude" }], "altitude")[0].color, [255, 0, 0]);
  const differing = parseSymbology(symbologyFile);
  differing.datablock.get("odd flight level")!.rgb = [1, 2, 3];
  const drawn = [{ item: item(4, 2), slot: slot(), where: "row 1" }];
  assert.ok(colourQuestions(differing, settings(), drawn).some((question) => question.key === COLOUR_KEYS.evenOdd));
});

test("ArrivalDepartureItemColours_AreAsked, and the chosen keys colour the item", () => {
  const drawn = [{ item: item(17, 9), slot: slot(), where: "row 1" }];
  assert.ok(colourQuestions(symbology(), settings(), drawn).some((question) => question.key === COLOUR_KEYS.arrivalsDepartures));
  const rendered = colourRendered(context({ [COLOUR_KEYS.arrivalsDepartures]: "station" }), item(17, 9), slot(), [{ itemName: "destination" }], "destination");
  assert.deepEqual(rendered.map((copy) => copy.color), [[0, 0, 255], [255, 0, 255], undefined]);
  assert.deepEqual(rendered[0].applyWhen, ["AND", [["==", "isArrival", "1"], ["NOT", [["==", "squawk", "7700"]]]]]);
});

test("UnidentifiedTracksAndPluginItems_TakeNoItemColour", () => {
  assert.deepEqual(colourRendered(context(), item(19, 3), slot(1), [{ itemName: "scratchpad" }], "x"), [{ itemName: "scratchpad" }]);
  assert.deepEqual(colourRendered(context(), item(43, 3, "TopSky plugin"), slot(), [{ itemName: "computedCFL" }], "x"), [{ itemName: "computedCFL" }]);
});

test("the fixture family with its symbology converts to the golden airborne section and report, which validates", () => {
  const fam = family();
  const conversion = convertFamily(fam, planQuestions(fam, structure()), colourDecisions(), structure());
  const section = `${JSON.stringify(conversion.section, null, 2)}\n`;
  // The fixture folder is the machine's, and its separator the platform's.
  const report = formatReportMarkdown(fam, conversion, "Tags.txt").split(fixtures + path.sep).join("<fixtures>/");
  const goldenSection = path.join(fixtures, "Fixture.symbology.airborne.json");
  const goldenReport = path.join(fixtures, "Fixture.symbology.report.md");
  if (process.env.NEORADAR_UPDATE_ES_TAGS_GOLDEN === "1") {
    fs.writeFileSync(goldenSection, section);
    fs.writeFileSync(goldenReport, report);
  }
  assert.equal(section, fs.readFileSync(goldenSection, "utf-8").replace(/\r\n/g, "\n"));
  assert.equal(report, fs.readFileSync(goldenReport, "utf-8").replace(/\r\n/g, "\n"));
  const validate = new Ajv({ allErrors: true, strict: false }).compile({ $ref: "#/$defs/section", $defs: (LABELS_SCHEMA as { $defs: object }).$defs });
  assert.ok(validate(conversion.section), JSON.stringify(validate.errors));
});

test("every Datablock line is reported: what it became, or why it is not a label setting", () => {
  const conversion = convertFamily(family(), planQuestions(family(), structure()), colourDecisions(), structure());
  const texts = conversion.report.filter((line) => line.section === "symbology").map((line) => line.text);
  assert.equal(texts.filter((text) => text.startsWith("Datablock:")).length, symbology().datablock.size);
  assert.ok(texts.some((text) => text.startsWith("Datablock:SCTA warning leader (line 34) rgb(255, 0, 0): not a label setting: STCA visuals belong to the mapstyle or policy.")));
  assert.ok(texts.some((text) => text.startsWith("Datablock:active item background (line 27)") && text.includes("NeoRadar has no per-item hover highlight")));
  assert.ok(texts.some((text) => text.startsWith("The other sections of") && text.includes("Airports (1)")));
});

test("CoordinationColours_AreNotAsked_ForAnItemWhoseColouringFieldComesFirst", () => {
  const userColoured = [{ item: item(52, 5), slot: slot(), where: "row 1" }];
  assert.ok(!colourQuestions(symbology(), settings(), userColoured).some((question) => question.key === COLOUR_KEYS.coordination));
  const attentionColoured = [{ item: item(52, 1), slot: slot(), where: "row 1" }];
  assert.ok(colourQuestions(symbology(), settings(), attentionColoured).some((question) => question.key === COLOUR_KEYS.coordination));
});
