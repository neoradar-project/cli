import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv";

import { migrateLabelsConfig } from "../src/commands/migrate-labels";
import labelsSchema from "../src/definitions/labels.schema.json";
import catalog from "../src/definitions/es-tags/neoradar-catalog.json";
import { CLI_ROOT } from "./sibling-repos";

// The base package `init` downloads. Absent in CI, where this skips: NEORADAR_BASEPACKAGE_DIR, else the sibling of this repo.
function findBasePackage(): string {
  const fromEnv = process.env.NEORADAR_BASEPACKAGE_DIR;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const sibling = path.join(path.dirname(CLI_ROOT), "base-package");
  return fs.existsSync(sibling) ? sibling : "";
}

const BASE_PACKAGE = findBasePackage();
const LABELS_FILE = path.join(BASE_PACKAGE, "systems", "default", "labels.json");
const SKIP = BASE_PACKAGE === "" || !fs.existsSync(LABELS_FILE);

function readLabels(): any {
  return JSON.parse(fs.readFileSync(LABELS_FILE, "utf-8"));
}

function itemNames(section: any): string[] {
  return section.labels.flatMap((variant: any) => variant.rows.flat().map((item: any) => item.itemName as string));
}

test("the base package's labels.json passes the labels schema", { skip: SKIP }, () => {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(labelsSchema);

  assert.ok(validate(readLabels()), JSON.stringify(validate.errors));
});

test("migrate-labels leaves the base package's labels.json alone", { skip: SKIP }, () => {
  assert.equal(migrateLabelsConfig(readLabels()).changed, false);
});

test("the base package's ground and airborne tags each draw the callsign, level and ground speed from catalogue keys", { skip: SKIP }, () => {
  const labels = readLabels();
  const known = new Set(catalog.items.map((item) => item.key));

  for (const section of [labels.ground, labels.airborne]) {
    const names = itemNames(section);
    assert.ok(section.labels.every((variant: any) => variant.rows.length > 0), "no variant is empty");
    for (const name of ["callsign", "altitude", "groundSpeed"]) assert.ok(names.includes(name), name);
    for (const name of names) assert.ok(known.has(name), `${name} is in the catalogue`);
  }
});

const FILTER_STATES = ["kUnfiltered", "kUpperFiltered", "kLowerFiltered"];

// A variant that asks for nothing: no expression, no attention state, and no filter state short of all three.
function catchesEverything(variant: any): boolean {
  const filters: string[] | undefined = variant.applyToFilterStates;
  return (
    variant.applyWhen === undefined &&
    variant.applyToAttentionStates === undefined &&
    (filters === undefined || FILTER_STATES.every((state) => filters.includes(state)))
  );
}

function readJson(...parts: string[]): any {
  return JSON.parse(fs.readFileSync(path.join(BASE_PACKAGE, ...parts), "utf-8"));
}

test("the base package's targets.json draws every aircraft: a catch-all variant in each section", { skip: SKIP }, () => {
  const targets = readJson("systems", "default", "targets.json");

  assert.ok(targets.airborneSymbology.some(catchesEverything), "airborne has a catch-all variant");
  assert.ok(targets.groundSymbology.default.some(catchesEverything), "ground default has a catch-all variant");
});

test("every plotShape the base package's targets name is in its shapes.json", { skip: SKIP }, () => {
  const targets = readJson("systems", "default", "targets.json");
  const variants: any[] = [...targets.airborneSymbology, ...targets.groundSymbology.default];
  const shapes = Object.keys(readJson("systems", "shapes.json").shapes);

  for (const variant of variants) {
    assert.ok(variant.plotShape ?? variant.plotImage, "a variant draws a shape or an image");
    if (variant.plotShape) assert.ok(shapes.includes(variant.plotShape), `${variant.plotShape} is defined`);
  }
});
