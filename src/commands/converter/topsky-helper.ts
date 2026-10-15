import { Ora } from "ora";
import { layerSlug } from "../../helper/layer-file";
import { TopSkyLine } from "./topsky/topsky-lexer";
import { logSCTParsingWarning } from "../../helper/logger";

export interface TopSkyMap {
  name: string;
  // Its MAP line, which a warning about the map names.
  line?: TopSkyLine;
  folder: string;
  // TopSky's LAYER; absent is layer 1.
  order?: number;
  // Its ACTIVE lines as a condition; absent for a map with none, which a profile shows.
  showWhen?: unknown;
  // The uuids of the sector-file items it draws whenever it is drawn: its SCTFILEDATA lines.
  includes?: string[];
  // false leaves it out of Map Edit's list: TopSky's HIDDEN.
  listed?: false;
  // Its OTHER_MAP_ACT lines, resolved once every map is built.
  otherMapActs?: TopSkyLine[];
  featureCollection: GeoJSON.FeatureCollection;
}

export const createEmptyMap = (): TopSkyMap => ({
  name: "",
  folder: "",
  featureCollection: {
    type: "FeatureCollection",
    features: [],
  },
});

export const EMPTY_MAP: TopSkyMap = createEmptyMap();

export const pushMapIfValid = (map: TopSkyMap, maps: TopSkyMap[]): boolean => {
  if (map.featureCollection.features.length > 0 || (map.includes?.length ?? 0) > 0) {
    maps.push(map);
    return true;
  }
  return false;
};

export const parseColorDef = (line: string): [string, number[]] | undefined => {
  const parts = line.split(":");
  if (parts.length < 3) {
    logSCTParsingWarning(
      `Invalid COLORDEF line: "${line}". Expected format: "COLORDEF:<colorName>:<r>:<g>:<b>"`
    );
    return undefined;
  }
  const colorName = parts[1];
  const colorValues = parts.slice(2).map(Number);
  return [colorName, colorValues];
};

// The map's item uuid: its name and folder, slugged as a layer file name is.
export const getUUID = (map: TopSkyMap): string => layerSlug(`${map.name}-${map.folder}`);

export const pushFeatureIfValid = (
  currentLineString: GeoJSON.LineString | null,
  currentMultiLineString: GeoJSON.MultiLineString | null,
  // What the feature draws with: its lineStyle and zoom limits, empty for the layer's own style.
  drawn: Record<string, unknown>,
  map: TopSkyMap
): { lineString: null; multiLineString: null } => {
  if (currentLineString && currentLineString.coordinates.length > 0) {
    const feature: GeoJSON.Feature = {
      type: "Feature",
      geometry: currentLineString,
      properties: {
        name: map.name,
        type: map.folder,
        uuid: getUUID(map),
        ...drawn,
      },
    };
    map.featureCollection.features.push(feature);
  }

  if (currentMultiLineString && currentMultiLineString.coordinates.length > 0) {
    const feature: GeoJSON.Feature = {
      type: "Feature",
      geometry: currentMultiLineString,
      properties: {
        name: map.name,
        type: map.folder,
        uuid: getUUID(map),
        ...drawn,
      },
    };
    map.featureCollection.features.push(feature);
  }

  return { lineString: null, multiLineString: null };
};

export const checkIfColourIsValid = (
  color: string | null,
  colourMap: Record<string, number[]>,
  spinner: Ora
) => {
  if (color && !colourMap[color]) {
    logSCTParsingWarning(`Color "${color}" not defined in COLORDEF.`);
    spinner.warn(`Unknown color "${color}" in map.`);
    return false;
  }
  return true;
};
