import fs from "fs";
import path from "path";
import { Mercator } from "./topsky-coords";

/**
 * A <position> written as a name: a fix, VOR, NDB or airport identifier, or `Airport/runway` for a
 * threshold, looked up in the sector-file datasets the ESE step has already written. A name found
 * at more than one place answers the first and says so, so the caller can warn.
 */
export interface NamedPosition {
  at: Mercator;
  // How many places the name was found at, of the kind that answered.
  places: number;
}

export type PositionNames = (name: string) => NamedPosition | null;

// The order a name is looked up in, first kind holding it wins.
const POINT_LAYERS = ["fix", "vor", "ndb", "airport"];
const RUNWAY_LAYER = "runway";

export function positionNamesFrom(datasetsPath: string): PositionNames {
  let points: Map<string, Mercator[]>[] | null = null;
  let thresholds: Map<string, Mercator[]> | null = null;

  return (name: string): NamedPosition | null => {
    const key = name.trim().toUpperCase();
    if (!key) return null;
    if (key.includes("/")) {
      thresholds ??= readThresholds(datasetsPath);
      return answer(thresholds.get(key));
    }
    points ??= POINT_LAYERS.map((layer) => readPoints(datasetsPath, layer));
    for (const layer of points) {
      const found = answer(layer.get(key));
      if (found) return found;
    }
    return null;
  };
}

function answer(places: Mercator[] | undefined): NamedPosition | null {
  return places && places.length > 0 ? { at: places[0], places: places.length } : null;
}

function readFeatures(datasetsPath: string, layer: string): GeoJSON.Feature[] {
  const file = path.join(datasetsPath, `${layer}.geojson`);
  if (!fs.existsSync(file)) return [];
  return (JSON.parse(fs.readFileSync(file, "utf8")) as GeoJSON.FeatureCollection).features;
}

function add(index: Map<string, Mercator[]>, key: string, at: Mercator) {
  index.set(key, [...(index.get(key) ?? []), at]);
}

function readPoints(datasetsPath: string, layer: string): Map<string, Mercator[]> {
  const index = new Map<string, Mercator[]>();
  for (const feature of readFeatures(datasetsPath, layer)) {
    const name = feature.properties?.name;
    if (typeof name !== "string" || feature.geometry?.type !== "Point") continue;
    const [x, y] = feature.geometry.coordinates;
    add(index, name.trim().toUpperCase(), [x, y]);
  }
  return index;
}

// A runway feature runs from the threshold of its `name` to the threshold of its `oppositeId`.
function readThresholds(datasetsPath: string): Map<string, Mercator[]> {
  const index = new Map<string, Mercator[]>();
  for (const feature of readFeatures(datasetsPath, RUNWAY_LAYER)) {
    const { icao, name, oppositeId } = feature.properties ?? {};
    if (typeof icao !== "string" || feature.geometry?.type !== "LineString") continue;
    const [start, end] = feature.geometry.coordinates;
    if (typeof name === "string" && start) add(index, `${icao}/${name}`.toUpperCase(), [start[0], start[1]]);
    if (typeof oppositeId === "string" && end) add(index, `${icao}/${oppositeId}`.toUpperCase(), [end[0], end[1]]);
  }
  return index;
}
