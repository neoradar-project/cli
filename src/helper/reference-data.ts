import fs from "fs";
import path from "path";
import Ajv from "ajv";
import type { ErrorObject, ValidateFunction } from "ajv";
import holdsSchema from "../definitions/holds.schema.json";
import altimetrySchema from "../definitions/altimetry.schema.json";
import { AltimetryAirfield, AltimetryDocument, HoldLevel, HoldsDocument } from "../definitions/reference-data";

// The vAcc's reference data sits in data/ beside topsky/ in the package environment, never in package/.
export const REFERENCE_DATA_FOLDER = "data";
export const HOLDS_FILENAME = "holds.geojson";
export const ALTIMETRY_FILENAME = "altimetry.json";
export const HOLDS_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/data/holds.schema.json";
export const ALTIMETRY_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/data/altimetry.schema.json";

const ajv = new Ajv({ allErrors: true, strict: false });
const validateHolds = ajv.compile(holdsSchema);
const validateAltimetry = ajv.compile(altimetrySchema);

// The data/ files as the server reads them, compact and without the editor's $schema; a file that is
// absent has no entry. `warnings` are findings carried rather than refused, each naming its file.
export interface ReferenceData {
  holds?: string;
  altimetry?: string;
  warnings: { file: string; message: string }[];
}

function reasonOf(error: ErrorObject): string {
  const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
  if (error.keyword === "additionalProperties") {
    const key = String(error.params.additionalProperty);
    return `${where ? `${where}/` : ""}${key}: not a key that may be set here`;
  }
  return `${where || "document"}: ${error.message}`;
}

function readChecked(file: string, label: string, validate: ValidateFunction): unknown {
  let document: unknown;
  try {
    document = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    throw new Error(`${label} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!validate(document)) {
    throw new Error(`${label} is refused: ${(validate.errors ?? []).map(reasonOf).join("; ")}`);
  }
  return document;
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
}

// The entry an airfield reads: the first in file order whose icao is its code or a start of it.
export function airfieldEntryFor(airfields: readonly AltimetryAirfield[], icao: string): AltimetryAirfield | undefined {
  return airfields.find((entry) => icao.startsWith(entry.icao));
}

// The cross-references the schema cannot express. Each problem is a reason the file is refused.
export function altimetryProblems(document: AltimetryDocument): string[] {
  const problems: string[] = [];
  const tables = document.transitionLevels ?? [];
  const airfields = document.airfields ?? [];

  for (const id of duplicates(tables.map((table) => table.id))) problems.push(`transitionLevels: "${id}" is named twice`);
  for (const table of tables) {
    table.bands.forEach((band, index) => {
      const last = index === table.bands.length - 1;
      if (!last && band.belowHpa === undefined) problems.push(`transitionLevels/${table.id}/bands/${index}: only the last band may leave out belowHpa`);
      if (last && band.belowHpa !== undefined) problems.push(`transitionLevels/${table.id}/bands/${index}: the last band holds every higher QNH and takes no belowHpa`);
      const previous = index > 0 ? table.bands[index - 1].belowHpa : undefined;
      if (band.belowHpa !== undefined && previous !== undefined && band.belowHpa <= previous) {
        problems.push(`transitionLevels/${table.id}/bands/${index}: belowHpa ${band.belowHpa} does not rise above ${previous}`);
      }
    });
  }

  const tableById = new Map(tables.map((table) => [table.id, table]));
  const addsToTheAltitude = (id: string): boolean => (tableById.get(id)?.bands ?? []).some((band) => band.aboveTransitionAltitudeFt !== undefined);
  const checkRule = (where: string, tableId: string | undefined, transitionAltitudeFt: number | undefined): void => {
    if (tableId === undefined) return;
    if (!tableById.has(tableId)) problems.push(`${where}/transitionLevel/table: "${tableId}" names no table of transitionLevels`);
    else if (transitionAltitudeFt === undefined && addsToTheAltitude(tableId)) {
      problems.push(`${where}: table "${tableId}" adds to the transition altitude, and none is written`);
    }
  };

  for (const icao of duplicates(airfields.map((airfield) => airfield.icao))) problems.push(`airfields: "${icao}" is written twice`);
  airfields.forEach((airfield, index) => {
    const earlier = airfields.slice(0, index).find((entry) => entry.icao !== airfield.icao && airfield.icao.startsWith(entry.icao));
    if (earlier) problems.push(`airfields/${airfield.icao}: never read, because the earlier entry "${earlier.icao}" takes every airfield it names`);
    checkRule(`airfields/${airfield.icao}`, airfield.transitionLevel?.table, airfield.transitionAltitudeFt);
  });

  const tmas = document.tmas ?? [];
  for (const name of duplicates(tmas.map((tma) => tma.name))) problems.push(`tmas: "${name}" is written twice`);
  for (const tma of tmas) checkRule(`tmas/${tma.name}`, tma.transitionLevel.table, tma.transitionAltitudeFt);

  for (const name of duplicates((document.regions ?? []).map((region) => region.name))) problems.push(`regions: "${name}" is written twice`);
  return problems;
}

// The cross-references the schema cannot express. Each problem is a reason the file is refused.
export function holdsProblems(document: HoldsDocument): string[] {
  const problems: string[] = [];
  const ids = document.features.map((feature) => feature.id);
  for (const id of duplicates(ids)) problems.push(`features: hold id "${id}" is used twice`);
  const known = new Set(ids);
  for (const feature of document.features) {
    for (const separated of feature.properties.separatedHolds ?? []) {
      if (separated.hold === feature.id) problems.push(`${feature.id}/separatedHolds: names the hold itself`);
      else if (!known.has(separated.hold)) problems.push(`${feature.id}/separatedHolds: "${separated.hold}" names no hold of the file`);
    }
  }
  return problems;
}

const feetOf = (level: HoldLevel): number => (level.uom === "FL" ? level.value * 100 : level.value);

// Findings carried rather than refused: the facts may be the source's, and the author decides.
export function holdsWarnings(document: HoldsDocument, altimetry: AltimetryDocument | undefined): string[] {
  const warnings: string[] = [];
  const airfields = altimetry?.airfields ?? [];
  for (const feature of document.features) {
    const { lowerLimit, upperLimit, minimumLevels } = feature.properties;
    if (feetOf(lowerLimit) > feetOf(upperLimit)) {
      warnings.push(`${feature.id}: lowerLimit ${lowerLimit.value} ${lowerLimit.uom} is above upperLimit ${upperLimit.value} ${upperLimit.uom}`);
    }
    for (const rule of minimumLevels ?? []) {
      if (airfieldEntryFor(airfields, rule.airport)?.transitionLevel === undefined) {
        warnings.push(`${feature.id}/minimumLevels: no transition level is worked out for ${rule.airport} in ${REFERENCE_DATA_FOLDER}/${ALTIMETRY_FILENAME}, so the rule refuses only below its floor`);
      }
    }
  }
  return warnings;
}

// The data/ folder as the server reads it. A file that cannot be read, is not JSON, fails its schema or
// breaks a cross-reference throws with the reason; no file means no entry.
export function readReferenceData(packageEnvironmentPath: string): ReferenceData {
  const folder = path.join(packageEnvironmentPath, REFERENCE_DATA_FOLDER);
  const holdsFile = path.join(folder, HOLDS_FILENAME);
  const altimetryFile = path.join(folder, ALTIMETRY_FILENAME);
  const holdsLabel = `${REFERENCE_DATA_FOLDER}/${HOLDS_FILENAME}`;
  const altimetryLabel = `${REFERENCE_DATA_FOLDER}/${ALTIMETRY_FILENAME}`;
  const result: ReferenceData = { warnings: [] };

  let altimetry: AltimetryDocument | undefined;
  if (fs.existsSync(altimetryFile)) {
    altimetry = readChecked(altimetryFile, altimetryLabel, validateAltimetry) as AltimetryDocument;
    const problems = altimetryProblems(altimetry);
    if (problems.length > 0) throw new Error(`${altimetryLabel} is refused: ${problems.join("; ")}`);
    const { $schema: _editorHint, ...served } = altimetry;
    result.altimetry = JSON.stringify(served);
  }

  if (fs.existsSync(holdsFile)) {
    const holds = readChecked(holdsFile, holdsLabel, validateHolds) as HoldsDocument;
    const problems = holdsProblems(holds);
    if (problems.length > 0) throw new Error(`${holdsLabel} is refused: ${problems.join("; ")}`);
    result.warnings.push(...holdsWarnings(holds, altimetry).map((message) => ({ file: holdsLabel, message })));
    const { $schema: _editorHint, ...served } = holds;
    result.holds = JSON.stringify(served);
  }
  return result;
}
