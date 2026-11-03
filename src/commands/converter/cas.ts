import fs from "fs";
import path from "path";
import Ajv from "ajv";
import type { ErrorObject } from "ajv";
import { toMercator } from "@turf/projection";
import { parseSct, SCT } from "sector-file-tools";
import casSchema from "../../definitions/cas.schema.json";
import { containsPoint, PlanarFace, PlanarPoint, PlanarSegment, polygonize, signedArea } from "../../helper/polygonize";
import { REFERENCE_DATA_FOLDER } from "../../helper/reference-data";
import { fileFilesWithExtension as findFilesWithExtension } from "../../utils";

export const CAS_SOURCE_FILENAME = "cas.json";
export const CAS_DATASET_FILENAME = "cas.geojson";
export const CAS_DATASET_SCHEMA = "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/cas.schema.json";

export interface CasLimit {
  value?: number;
  uom: "FT" | "FL" | "SFC" | "UNL";
}

export interface CasVolumeSource {
  part?: string;
  at?: [number, number];
  class: string;
  lower: CasLimit;
  upper: CasLimit;
}

export interface CasAirspaceSource {
  name: string;
  source: string;
  volumes: CasVolumeSource[];
}

export interface CasSourceDocument {
  airspace: CasAirspaceSource[];
}

export interface CasFeature {
  type: "Feature";
  geometry: { type: "Polygon"; coordinates: PlanarPoint[][] };
  properties: { name: string; airspace: string; class: string; lower: CasLimit; upper: CasLimit; source: string };
}

export interface CasDataset {
  $schema: string;
  type: "FeatureCollection";
  name: string;
  features: CasFeature[];
}

/** The dataset, and the faces no volume claimed, each naming its group and a point inside it. */
export interface CasConversion {
  dataset: CasDataset;
  warnings: string[];
}

const validate = new Ajv({ allErrors: true, strict: false }).compile(casSchema);

function reasonOf(error: ErrorObject): string {
  const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
  if (error.keyword === "additionalProperties") return `${where ? `${where}/` : ""}${String(error.params.additionalProperty)}: not a key that may be set here`;
  return `${where || "document"}: ${error.message}`;
}

const label = `${REFERENCE_DATA_FOLDER}/${CAS_SOURCE_FILENAME}`;

// A face whose area over its perimeter is under this is a sliver between two near copies of one line; metres.
export const SLIVER_HALF_WIDTH_M = 25;

const perimeter = (ring: PlanarPoint[]): number =>
  ring.slice(1).reduce((sum, point, index) => sum + Math.hypot(point[0] - ring[index][0], point[1] - ring[index][1]), 0);
const isSliver = (face: PlanarFace): boolean => signedArea(face[0]) / perimeter(face[0]) < SLIVER_HALF_WIDTH_M;

/** data/cas.json checked against its schema; undefined when there is none. Throws with the reason a file is refused. */
export function readCasSource(packageEnvironmentPath: string): CasSourceDocument | undefined {
  const file = path.join(packageEnvironmentPath, REFERENCE_DATA_FOLDER, CAS_SOURCE_FILENAME);
  if (!fs.existsSync(file)) return undefined;
  let document: unknown;
  try {
    document = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    throw new Error(`${label} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!validate(document)) throw new Error(`${label} is refused: ${(validate.errors ?? []).map(reasonOf).join("; ")}`);
  return document as unknown as CasSourceDocument;
}

/** Each [ARTCC HIGH] and [ARTCC LOW] group as planar segments, by its name; a name in both sections takes both. */
export function casGroupsOf(sct: SCT): Map<string, PlanarSegment[]> {
  const groups = new Map<string, PlanarSegment[]>();
  for (const geo of [...sct.artccHigh, ...sct.artccLow]) {
    const segments = groups.get(geo.id) ?? [];
    for (const segment of geo.segments) {
      const from = "position" in segment.start ? segment.start.position : segment.start;
      const to = "position" in segment.end ? segment.end.position : segment.end;
      segments.push([toMercator([from.lonFloat, from.latFloat]) as PlanarPoint, toMercator([to.lonFloat, to.latFloat]) as PlanarPoint]);
    }
    groups.set(geo.id, segments);
  }
  return groups;
}

const round = (point: PlanarPoint): PlanarPoint => [Math.round(point[0] * 100) / 100, Math.round(point[1] * 100) / 100];

// A point well inside a ring for the log: the middle of the longest run of a horizontal line through its centre of area.
function pointInside(ring: PlanarPoint[]): [number, number] {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const crossings: number[] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const [a, b] = [ring[i], ring[i + 1]];
    if (a[1] > y !== b[1] > y) crossings.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
  }
  crossings.sort((p, q) => p - q);
  let best: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, y];
  let width = -1;
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    if (crossings[i + 1] - crossings[i] > width) {
      width = crossings[i + 1] - crossings[i];
      best = [(crossings[i] + crossings[i + 1]) / 2, y];
    }
  }
  const lon = (best[0] / 6378137) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(best[1] / 6378137)) - Math.PI / 2) * (180 / Math.PI);
  return [Math.round(lat * 10000) / 10000, Math.round(lon * 10000) / 10000];
}

/**
 * The dataset of every volume the source names, in the source's order. Throws with every reason the
 * source is refused: a group the sector file does not draw, a point in no face, two volumes in one face,
 * several volumes with no point.
 */
export function buildCasDataset(source: CasSourceDocument, groups: Map<string, PlanarSegment[]>, sectorFileName: string): CasConversion {
  const problems: string[] = [];
  const warnings: string[] = [];
  const features: CasFeature[] = [];

  for (const airspace of source.airspace) {
    const segments = groups.get(airspace.name);
    if (segments === undefined) {
      problems.push(`"${airspace.name}" is no [ARTCC HIGH] or [ARTCC LOW] group of ${sectorFileName}`);
      continue;
    }
    const enclosed = polygonize(segments);
    const faces: PlanarFace[] = enclosed.filter((face) => !isSliver(face)).sort((a, b) => signedArea(a[0]) - signedArea(b[0]));
    if (faces.length < enclosed.length) {
      warnings.push(`"${airspace.name}": ${enclosed.length - faces.length} sliver face(s) between near copies of one line are left out`);
    }
    if (faces.length === 0) {
      problems.push(`"${airspace.name}" encloses no face: its lines never close a ring`);
      continue;
    }

    const unpointed = airspace.volumes.filter((volume) => volume.at === undefined);
    if (unpointed.length > 0 && airspace.volumes.length > 1) {
      problems.push(`"${airspace.name}" has ${airspace.volumes.length} volumes and ${unpointed.length} without a point; each needs one`);
      continue;
    }
    // A volume with no point names no face, so it may stand only for a group that draws one.
    if (unpointed.length > 0 && faces.length > 1) {
      problems.push(`"${airspace.name}" draws ${faces.length} faces and its volume has no point; give it the point of the face it is`);
      continue;
    }

    const claimed = new Map<number, CasVolumeSource>();
    for (const volume of airspace.volumes) {
      const name = volume.part ?? airspace.name;
      const indices = volume.at === undefined
        ? faces.map((_, index) => index)
        : [faces.findIndex((face) => containsPoint(face, toMercator([volume.at![1], volume.at![0]]) as PlanarPoint))];
      if (indices[0] === -1) {
        problems.push(`"${airspace.name}" ${name}: the point ${volume.at!.join(", ")} lies in none of the group's ${faces.length} faces`);
        continue;
      }
      for (const index of indices) {
        const other = claimed.get(index);
        if (other !== undefined) {
          problems.push(`"${airspace.name}": ${name} and ${other.part ?? airspace.name} are in one face`);
          continue;
        }
        claimed.set(index, volume);
      }
    }

    faces.forEach((face, index) => {
      const volume = claimed.get(index);
      if (volume === undefined) {
        warnings.push(`"${airspace.name}": a face around ${pointInside(face[0]).join(", ")} has no volume and is left out`);
        return;
      }
      features.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: face.map((ring) => ring.map(round)) },
        properties: {
          name: volume.part ?? airspace.name,
          airspace: airspace.name,
          class: volume.class,
          lower: volume.lower,
          upper: volume.upper,
          source: airspace.source,
        },
      });
    });
  }

  if (problems.length > 0) throw new Error(`${label} is refused: ${problems.join("; ")}`);
  return { dataset: { $schema: CAS_DATASET_SCHEMA, type: "FeatureCollection", name: `controlled airspace from ${sectorFileName}`, features }, warnings };
}

/**
 * data/cas.json joined with the sector file under sector_files/; undefined when there is no data/cas.json.
 * Throws with the reason it is refused, before anything is written.
 */
export function prepareControlledAirspace(packageEnvironmentPath: string): CasConversion | undefined {
  const source = readCasSource(packageEnvironmentPath);
  if (source === undefined) return undefined;
  const sectorFiles = path.join(packageEnvironmentPath, "sector_files");
  const sctName = fs.existsSync(sectorFiles) ? findFilesWithExtension(sectorFiles, [".sct", ".sct2"])[0] : undefined;
  if (sctName === undefined) throw new Error(`${label} is refused: no .sct or .sct2 under sector_files/ to take its outlines from`);
  const sct = parseSct(fs.readFileSync(path.join(sectorFiles, sctName), "utf-8"));
  return buildCasDataset(source, casGroupsOf(sct), sctName);
}

export function writeControlledAirspace(datasetsPath: string, conversion: CasConversion): string {
  const file = path.join(datasetsPath, CAS_DATASET_FILENAME);
  fs.writeFileSync(file, JSON.stringify(conversion.dataset));
  return file;
}
