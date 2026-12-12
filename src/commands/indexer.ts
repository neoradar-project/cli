import ora from "ora";
import fs from "fs";
import path from "path";
import { askForConfirmation } from "../utils";
import { scrubRetiredNseSections } from "../helper/nse";
import { PackageManifest } from "../definitions/package-defs";
import { MAPS_FOLDER, readLayerHeader } from "../helper/layer-file";

const DEFAULT_LABEL_LAYERS = ["label"];

const DEFAULT_LAYERS_WITH_LABELS = ["fix", "vor", "ndb", "airport", "runway"];

const PREFERRED_LAYER_ORDER = [
  "region",
  "artcc",
  "artccHigh",
  "artccLow",
  "lowAirway",
  "highAirway",
  "sid",
  "star",
  "geo",
  "fix",
  "vor",
  "ndb",
  "airport",
  "runway",
  "label",
];

export interface IndexedLayer {
  // The manifest source: the file's path under datasets/, without .geojson, "/" separated.
  source: string;
  name: string;
  items: number;
}

export interface IndexResult {
  layers: IndexedLayer[];
  // Layer files that cannot be listed, each with the reason.
  refused: { source: string; reason: string }[];
  added: string[];
}

/**
 * Adds a manifest mapLayers row for every layer file under datasets/ and datasets/maps/ that has
 * none, named by the file's header. It never removes or edits a row. The item tables live in the
 * layer files themselves, so nothing is written to nse.json but the removal of retired sections.
 */
export const indexer = async (packagePath: string, skipConfirmation: boolean = false) => {
  if (!skipConfirmation) {
    const confirm = await askForConfirmation(
      "\n⚠️  CAUTION: This operation will add a manifest layer for every layer file that has none. It will NOT remove or modify existing layers in your manifest"
    );

    if (!confirm) {
      console.log("Conversion aborted by user.");
      return;
    }
  }

  let datasetPath = `${packagePath}/package/datasets`;
  if (!fs.existsSync(`${packagePath}/package`) && fs.existsSync(`${packagePath}/datasets`)) {
    datasetPath = `${packagePath}/datasets`;
  } else if (!fs.existsSync(datasetPath)) {
    console.error(`Dataset path does not exist: ${datasetPath}. Please provide a valid package path.`);
    return;
  }

  const spinner = ora(`Indexing layer files in: ${datasetPath}`).start();
  const result = indexDatasets(datasetPath);

  for (const refused of result.refused) {
    spinner.warn(`datasets/${refused.source}.geojson is not listed: ${refused.reason}. Rebuild it with this neoradar-cli, or delete it.`);
  }
  for (const layer of result.layers) {
    spinner.info(`Layer ${layer.source}: "${layer.name}", ${layer.items} items`);
  }
  if (result.added.length > 0) {
    spinner.info(`Manifest updated with ${result.added.length} new layers: ${result.added.join(", ")}.`);
  } else {
    spinner.info("No new layers to add to the manifest.");
  }
  spinner.succeed("Indexing completed successfully.");
};

// The work of the index command, without the prompt and the spinner.
export function indexDatasets(datasetPath: string): IndexResult {
  const result: IndexResult = { layers: [], refused: [], added: [] };

  scrubRetiredNseSections(datasetPath);

  for (const source of layerSources(datasetPath)) {
    const header = readLayerHeader(path.join(datasetPath, `${source}.geojson`));
    if (header.refusal) {
      result.refused.push({ source, reason: header.refusal });
      continue;
    }
    result.layers.push({ source, name: header.name ?? source, items: header.items.length });
  }

  const manifestPath = path.join(datasetPath, "..", "manifest.json");
  if (!fs.existsSync(manifestPath)) return result;

  const manifestData = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as PackageManifest;
  const mapLayers = manifestData.mapLayers || [];
  const existing = new Set(mapLayers.map((layer) => layer.source));
  for (const layer of sortLayersByPreferredOrder(result.layers)) {
    if (existing.has(layer.source)) continue;
    mapLayers.push({
      source: layer.source,
      type: "geojson",
      name: layer.name,
      hasLabels: DEFAULT_LAYERS_WITH_LABELS.includes(layer.source.toLowerCase()),
      isLabelLayer: DEFAULT_LABEL_LAYERS.includes(layer.source.toLowerCase()),
    });
    result.added.push(layer.source);
  }

  if (result.added.length > 0) {
    manifestData.mapLayers = mapLayers;
    fs.writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2));
  }
  return result;
}

// datasets/*.geojson, then datasets/maps/*.geojson, each in name order.
export function layerSources(datasetPath: string): string[] {
  const inFolder = (folder: string, prefix: string) =>
    fs.existsSync(folder)
      ? fs
          .readdirSync(folder)
          .filter((file) => file.endsWith(".geojson") && fs.statSync(path.join(folder, file)).isFile())
          .sort()
          .map((file) => prefix + file.replace(/\.geojson$/, ""))
      : [];
  return [...inFolder(datasetPath, ""), ...inFolder(path.join(datasetPath, MAPS_FOLDER), `${MAPS_FOLDER}/`)];
}

const sortLayersByPreferredOrder = (layers: IndexedLayer[]): IndexedLayer[] => {
  return [...layers].sort((a, b) => {
    const indexA = PREFERRED_LAYER_ORDER.indexOf(a.source);
    const indexB = PREFERRED_LAYER_ORDER.indexOf(b.source);
    if (indexA !== -1 && indexB !== -1) {
      return indexA - indexB;
    }
    if (indexA !== -1 && indexB === -1) {
      return -1;
    }
    if (indexA === -1 && indexB !== -1) {
      return 1;
    }
    return 0;
  });
};
