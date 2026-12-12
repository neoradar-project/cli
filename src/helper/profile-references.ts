import fs from "fs";
import path from "path";
import { PackageManifest } from "../definitions/package-defs";
import { layerSources } from "../commands/indexer";
import { readLayerHeader } from "./layer-file";

// What a profile may name in a package: its map items by the layer listing them, its unlisted layer files' items, and its systems.
export interface PackageReferences {
  itemLayer: Map<string, string>;
  unlistedItemLayer: Map<string, string>;
  systems: Set<string>;
  unreadableLayers: string[];
}

// Read as the client loads a package: the manifest's mapLayers files' item tables, and the folders under systems/.
export function readPackageReferences(packageDir: string): PackageReferences {
  const datasetsDir = path.join(packageDir, "datasets");
  const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, "manifest.json"), "utf-8")) as Partial<PackageManifest>;
  const listed = new Set((manifest.mapLayers ?? []).map((layer) => layer.source).filter((source): source is string => typeof source === "string"));
  const references: PackageReferences = { itemLayer: new Map(), unlistedItemLayer: new Map(), systems: new Set(), unreadableLayers: [] };

  const readItems = (source: string, into: Map<string, string>): void => {
    const file = path.join(datasetsDir, `${source}.geojson`);
    if (!fs.existsSync(file)) {
      if (listed.has(source)) references.unreadableLayers.push(`datasets/${source}.geojson is in mapLayers but does not exist`);
      return;
    }
    let header: ReturnType<typeof readLayerHeader>;
    try {
      header = readLayerHeader(file);
    } catch (error) {
      references.unreadableLayers.push(`datasets/${source}.geojson cannot be read: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (header.refusal) {
      references.unreadableLayers.push(`datasets/${source}.geojson is refused: ${header.refusal}`);
      return;
    }
    for (const item of header.items) {
      if (typeof item?.uuid === "string" && !into.has(item.uuid)) into.set(item.uuid, source);
    }
  };

  for (const source of listed) readItems(source, references.itemLayer);
  if (fs.existsSync(datasetsDir)) {
    for (const source of layerSources(datasetsDir).filter((source) => !listed.has(source))) readItems(source, references.unlistedItemLayer);
  }

  const systemsDir = path.join(packageDir, "systems");
  if (fs.existsSync(systemsDir)) {
    for (const entry of fs.readdirSync(systemsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) references.systems.add(entry.name.toLowerCase());
    }
  }
  return references;
}

// Each map item, layer or system the profile names that the package does not have, one sentence each.
export function unknownProfileReferences(profilePath: string, profileText: string, references: PackageReferences): string[] {
  let profile: { atmSystem?: unknown; map?: { items?: unknown } };
  try {
    profile = JSON.parse(profileText);
  } catch (error) {
    return [`${profilePath} cannot be read as JSON: ${error instanceof Error ? error.message : String(error)}`];
  }

  const problems: string[] = [];
  const items = Array.isArray(profile?.map?.items) ? (profile.map!.items as { uuid?: unknown }[]) : [];
  for (const item of items) {
    const uuid = item?.uuid;
    if (typeof uuid !== "string") {
      problems.push(`${profilePath} has a map item with no uuid`);
      continue;
    }
    if (references.itemLayer.has(uuid)) continue;
    const unlisted = references.unlistedItemLayer.get(uuid);
    problems.push(
      unlisted !== undefined
        ? `${profilePath} names map item ${uuid}, whose layer datasets/${unlisted}.geojson is not in manifest.json mapLayers`
        : `${profilePath} names map item ${uuid}, which no map layer of the package holds`
    );
  }

  const system = profile?.atmSystem;
  if (typeof system === "string" && system.trim() !== "" && !references.systems.has(system.toLowerCase())) {
    problems.push(`${profilePath} names system ${system}, and the package has no systems/${system} folder`);
  }
  return problems;
}
