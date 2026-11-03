import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv";

import { convertFamily, planQuestions } from "../src/commands/es-tags/mapper";
import { hoistStyleDefaults } from "../src/commands/es-tags/style-defaults";
import { defaultSettings } from "../src/commands/es-tags/structure";
import { parseSymbology } from "../src/commands/es-tags/symbology";
import { LABELS_SCHEMA } from "../src/commands/es-tags/tables";
import { findFamily, parseTagsFile } from "../src/commands/es-tags/tags-file";
import { replaceAirborne } from "../src/commands/es-tags/into";

const fixtures = path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags");

test("HoistStyleDefaults_MovesAValueEveryVariantShares, and keeps a differing one in the variants", () => {
  const { styleDefaults, styleVariants } = hoistStyleDefaults([
    { description: "a", applyWhen: ["==", "squawk", "7700"], textColor: [1, 2, 3], detailedBackgroundColor: [0, 0, 125], leaderLineColor: [1, 2, 3] },
    { description: "b", applyToAttentionStates: ["kAssumed"], textColor: [4, 5, 6], detailedBackgroundColor: [0, 0, 125], leaderLineColor: [4, 5, 6] },
  ]);
  assert.deepEqual(styleDefaults, { detailedBackgroundColor: [0, 0, 125] });
  assert.deepEqual(styleVariants, [
    { description: "a", applyWhen: ["==", "squawk", "7700"], textColor: [1, 2, 3], leaderLineColor: [1, 2, 3] },
    { description: "b", applyToAttentionStates: ["kAssumed"], textColor: [4, 5, 6], leaderLineColor: [4, 5, 6] },
  ]);
});

test("HoistStyleDefaults_KeepsAKeySomeVariantLacks, and never hoists a selector", () => {
  const { styleDefaults, styleVariants } = hoistStyleDefaults([
    { description: "same", applyWhen: ["==", "squawk", "7700"], backgroundColor: [9, 9, 9] },
    { description: "same", applyWhen: ["==", "squawk", "7700"] },
  ]);
  assert.deepEqual(styleDefaults, {});
  assert.deepEqual(styleVariants[0], { description: "same", applyWhen: ["==", "squawk", "7700"], backgroundColor: [9, 9, 9] });
});

test("HoistStyleDefaults_OneVariant: every style key moves, the variant keeps its selectors", () => {
  const { styleDefaults, styleVariants } = hoistStyleDefaults([{ description: "only", applyToAttentionStates: ["kAssumed"], textColor: [1, 1, 1], leaderLineColor: [2, 2, 2] }]);
  assert.deepEqual(styleDefaults, { textColor: [1, 1, 1], leaderLineColor: [2, 2, 2] });
  assert.deepEqual(styleVariants, [{ description: "only", applyToAttentionStates: ["kAssumed"] }]);
  assert.deepEqual(hoistStyleDefaults([]), { styleDefaults: {}, styleVariants: [] });
});

test("the converted airborne section carries styleDefaults and validates against the schema with styleDefaults", () => {
  const family = findFamily(parseTagsFile(fs.readFileSync(path.join(fixtures, "Tags.txt"), "latin1")), "Fixture");
  const structure = { settings: defaultSettings(), symbology: parseSymbology(path.join(fixtures, "Symbology.txt")) };
  const decisions = {
    ...JSON.parse(fs.readFileSync(path.join(fixtures, "decisions.json"), "utf-8")).decisions,
    "colour|redundant": { name: "the Datablock colour redundant", answer: { choice: "outgoing-transfer" } },
    "colour|kIntruder": { name: "the colour of the kIntruder attention state", answer: { choice: "non-concerned" } },
    "colour|coordination": { name: "the Datablock coordination colours", answer: { choice: "by-negotiation" } },
    "colour|leader-notified-concerned": { name: "the leader line colour of kNotified and kConcerned", answer: { choice: "notified" } },
  };
  const { section } = convertFamily(family, planQuestions(family, structure), decisions, structure);
  assert.deepEqual(section.styleDefaults, { detailedBackgroundColor: [0, 0, 128] });
  assert.ok((section.styleVariants as Record<string, unknown>[]).every((variant) => !("detailedBackgroundColor" in variant)));
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validateSection = ajv.compile({ $ref: "#/$defs/section", $defs: (LABELS_SCHEMA as { $defs: object }).$defs });
  assert.ok(validateSection(section), JSON.stringify(validateSection.errors));

  // --into replaces the airborne section whole, an existing styleDefaults with it.
  const existing = JSON.stringify({ ground: { labels: [] }, airborne: { labels: [], styleDefaults: { textColor: [7, 7, 7] } } }, null, 2);
  const written = JSON.parse(replaceAirborne(existing, section));
  assert.deepEqual(written.airborne.styleDefaults, { detailedBackgroundColor: [0, 0, 128] });
  assert.ok(ajv.compile(LABELS_SCHEMA)(written));
});
