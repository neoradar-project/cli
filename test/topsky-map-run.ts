import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import logger from "../src/helper/logger";
import { runTopSkyPipeline, TOPSKY_FOLDER } from "../src/commands/converter/topsky";

// Runs the maps stage over one TopSkyMaps.txt (and any other topsky/ files given) in a scratch
// package, and returns every layer file it wrote, keyed by its path under datasets/.

export interface MapLayerFile {
  type: string;
  name?: string;
  origin?: { kind: string; file?: string; version?: string };
  symbols?: Record<string, { strokeWidth?: number; elements: Record<string, unknown>[] }>;
  tags?: string[];
  conditions?: Record<string, unknown>;
  items?: ({ uuid: string; name: string } & Record<string, unknown>)[];
  features: GeoJSON.Feature[];
}

export interface MapRun {
  layers: Record<string, MapLayerFile>;
  // The sector-file layers given, as the run left them, by layer name.
  datasets: Record<string, MapLayerFile>;
  warnings: string[];
}

export async function runMaps(
  maps: string[],
  others: Record<string, string[]> = {},
  // A sector-file layer as its features, or whole with its item table.
  datasets: Record<string, GeoJSON.Feature[] | { items: { uuid: string; name: string }[]; features: GeoJSON.Feature[] }> = {},
  options: { timezone?: string; positions?: ReadonlySet<string>; manifestSources?: string[] } = {}
): Promise<MapRun> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-map-run-"));
  const warnings: string[] = [];
  const original = logger.warn;
  logger.warn = ((message: unknown) => {
    warnings.push(String(message));
    return logger;
  }) as typeof logger.warn;
  try {
    const folder = path.join(root, TOPSKY_FOLDER);
    const datasetsPath = path.join(root, "package", "datasets");
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(datasetsPath, { recursive: true });
    for (const [layer, features] of Object.entries(datasets)) {
      const layerFile = Array.isArray(features) ? { type: "FeatureCollection", features } : { type: "FeatureCollection", ...features };
      fs.writeFileSync(path.join(datasetsPath, `${layer}.geojson`), JSON.stringify(layerFile));
    }
    if (options.manifestSources) {
      const mapLayers = options.manifestSources.map((source) => ({ name: source, type: "geojson", source }));
      fs.writeFileSync(path.join(root, "package", "manifest.json"), JSON.stringify({ mapLayers }));
    }
    for (const [name, lines] of Object.entries({ "TopSkyMaps.txt": maps, ...others })) {
      fs.writeFileSync(path.join(folder, name), lines.join("\r\n") + "\r\n", "utf8");
    }
    await runTopSkyPipeline(root, { timezone: options.timezone ?? "UTC", positions: options.positions, only: ["maps"] });

    const layers: Record<string, MapLayerFile> = {};
    const mapsPath = path.join(datasetsPath, "maps");
    if (fs.existsSync(mapsPath)) {
      for (const file of fs.readdirSync(mapsPath)) {
        layers[`maps/${file}`] = JSON.parse(fs.readFileSync(path.join(mapsPath, file), "utf8")) as MapLayerFile;
      }
    }
    const written: Record<string, MapLayerFile> = {};
    for (const layer of Object.keys(datasets)) {
      written[layer] = JSON.parse(fs.readFileSync(path.join(datasetsPath, `${layer}.geojson`), "utf8")) as MapLayerFile;
    }
    return { layers, datasets: written, warnings };
  } finally {
    logger.warn = original;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The lineStyle of every feature of one layer, in file order.
export function lineStyles(run: MapRun, layer: string): unknown[] {
  return (run.layers[layer]?.features ?? []).map((feature) => feature.properties?.lineStyle);
}
