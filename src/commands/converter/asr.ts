import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from "fs";
import { join, parse, relative } from "path";
import * as turf from "@turf/turf";
import { toMercator } from "@turf/projection";

import { layerSlug } from "../../helper/layer-file";

interface StpItem {
  showLabel: boolean;
  uuid: string;
  pointType?: string;
  // "off" forces the item off: TopSky's HideMaps.
  show?: "off";
}

interface StpFile {
  name: string;
  type: string;
  updatedAt: string;
  map: {
    center: {
      x: number;
      y: number;
    };
    windowArea: {
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
    };
    zoom: number;
    orientation: number;
    items: StpItem[];
    hideTags?: string[];
    showTags?: string[];
  };
}

// The four TopSky lines an ASR carries for the plugin's maps, PLUGIN:TopSky plugin:<setting>:<list>.
const TOPSKY_PLUGIN = "TopSky plugin";

class AsrFolderConverter {
  private static layerTypeMapping: { [key: string]: string } = {
    "ARTCC high boundary": "artccHigh",
    "ARTCC low boundary": "artccLow",
    "ARTCC boundary": "artcc",
    Regions: "region",
    "Low airways": "lowAirway",
    "High airways": "highAirway",
    Sids: "sid",
    Stars: "star",
    Geo: "geo",
    Fixes: "fix",
    VORs: "vor",
    NDBs: "ndb",
    Airports: "airport",
    Runways: "runway",
    "Free Text": "label",
  };

  private static pointTypes: Set<string> = new Set(["fix", "vor", "ndb", "airport"]);
  private static textOnlyTypes: Set<string> = new Set(["label"]);
  // The free-text group EuroScope lists the sector file's [LABELS] under.
  private static sctLabelGroup = "SCT2";

  private static createUniqueId(type: string, name: string): string {
    const typeStr = type.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
    const formatted = `${typeStr}-${name}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    return formatted.replace(/-+/g, "-").replace(/-$/g, "");
  }

  private static cleanName(name: string): string {
    return name.trim();
  }

  // "Group\Text": an SCT [LABELS] line is the item of its own text, a FREETEXT group is one
  // item, as the label dataset names them.
  private static freeTextItemName(name: string): string {
    const split = name.indexOf("\\");
    if (split < 0) return name.trim();
    const group = name.slice(0, split);
    return group === this.sctLabelGroup ? name.slice(split + 1).trim() : group.trim();
  }

  private static parseAsrLines(lines: string[]): {
    items: StpItem[];
    centerPoint: { x: number; y: number } | null;
    windowArea: { minX: number; minY: number; maxX: number; maxY: number };
    hideTags: string[];
    showTags: string[];
  } {
    let items: StpItem[] = [];
    const hideTags = new Set<string>();
    const showTags = new Set<string>();
    let centerPoint: { x: number; y: number } | null = null;
    let windowArea = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

    for (const line of lines) {
      const parts = line.split(":");
      if (parts.length < 2) continue;

      const type = parts[0].trim();

      if (type === "PLUGIN" && parts[1]?.trim() === TOPSKY_PLUGIN) {
        this.parseTopSkyLine(parts.slice(2).map((part) => part.trim()), items, hideTags, showTags);
        continue;
      }

      // If a layer line is found, parse it
      const mappedType = this.layerTypeMapping[type];
      if (mappedType) {
        const item = this.parseLayerLine(mappedType, parts);
        // Every line of one free-text group is the one item, listed once.
        const listed = item && this.textOnlyTypes.has(mappedType) && items.some((other) => other.uuid === item.uuid);
        if (item && !listed) items.push(item);
      }

      // Window area line
      if (type === "WINDOWAREA" && parts.length >= 5) {
        const bounds = parts.slice(1, 5).map((x) => parseFloat(x));
        const [minLat, minLon, maxLat, maxLon] = bounds;

        const point1 = turf.point([minLon, minLat]);
        const point2 = turf.point([maxLon, maxLat]);
        const center = turf.center(turf.featureCollection([point1, point2]));

        const [lon, lat] = center.geometry.coordinates;

        const [minX, minY] = toMercator([minLon, minLat]);
        const [maxX, maxY] = toMercator([maxLon, maxLat]);

        windowArea = { minX, minY, maxX, maxY };

        const [x, y] = toMercator([lon, lat]);

        if (!centerPoint) {
          centerPoint = { x, y };
        }
      }
    }

    return { items, centerPoint, windowArea, hideTags: [...hideTags], showTags: [...showTags] };
  }

  /**
   * HideMapData and ShowMapData are the tags a profile hides and shows, lowercased as the maps
   * stage writes them; ShowMaps and HideMaps are "folder\map" lists, forcing each map on or off.
   */
  private static parseTopSkyLine(fields: string[], items: StpItem[], hideTags: Set<string>, showTags: Set<string>): void {
    const [setting, ...rest] = fields;
    switch (setting) {
      case "HideMapData":
      case "ShowMapData":
        for (const tag of rest.join(":").split(",")) {
          const name = tag.trim().toLowerCase();
          if (name) (setting === "HideMapData" ? hideTags : showTags).add(name);
        }
        break;

      case "ShowMaps":
      case "HideMaps":
        for (const map of rest) {
          const slash = map.indexOf("\\");
          if (slash <= 0) continue;
          const uuid = layerSlug(`${map.slice(slash + 1)}-${map.slice(0, slash)}`);
          items.splice(0, items.length, ...items.filter((item) => item.uuid !== uuid));
          items.push(setting === "ShowMaps" ? { showLabel: false, uuid } : { showLabel: false, uuid, show: "off" });
        }
        break;
    }
  }

  private static parseLayerLine(type: string, parts: string[]): StpItem | null {
    const name = parts[1].trim();
    if (!name) return null;

    const cleanedName = this.textOnlyTypes.has(type) ? this.freeTextItemName(name) : this.cleanName(name);

    const item: StpItem = {
      showLabel: false,
      uuid: this.createUniqueId(type, cleanedName),
    };

    if (this.pointTypes.has(type)) {
      item.pointType = "icon+text";
    } else if (this.textOnlyTypes.has(type)) {
      item.pointType = "text";
    }

    return item;
  }

  private static convertContent(asrContent: string, filename: string): StpFile {
    const lines = asrContent.split("\n");

    const { items, centerPoint, windowArea, hideTags, showTags } = this.parseAsrLines(lines);

    return {
      name: parse(filename).name,
      type: "profile",
      updatedAt: new Date().toISOString(),
      map: {
        center: centerPoint || { x: 0, y: 0 },
        windowArea,
        zoom: 7,
        orientation: 0,
        items,
        ...(hideTags.length > 0 ? { hideTags } : {}),
        ...(showTags.length > 0 ? { showTags } : {}),
      },
    };
  }

  private static ensureDirectoryExists(dirPath: string): void {
    if (!existsSync(dirPath)) {
      mkdirSync(dirPath, { recursive: true });
    }
  }

  private static processFile(filepath: string, inputBasePath: string, outputBasePath: string): void {
    try {
      const content = readFileSync(filepath, "utf8");
      const relativePath = relative(inputBasePath, filepath);
      const parsedPath = parse(relativePath);

      const outputDirPath = join(outputBasePath, parse(relativePath).dir);
      this.ensureDirectoryExists(outputDirPath);

      const outputFilePath = join(outputDirPath, `${parsedPath.name}.stp`);

      const stpData = this.convertContent(content, parsedPath.name);
      writeFileSync(outputFilePath, JSON.stringify(stpData, null, 2));
    } catch (error) {
      console.error(`Error processing file ${filepath}:`, error);
    }
  }

  private static processDirectory(dirPath: string, inputBasePath: string, outputBasePath: string): void {
    const items = readdirSync(dirPath);

    for (const item of items) {
      const fullPath = join(dirPath, item);
      const stat = statSync(fullPath);

      if (stat.isDirectory()) {
        this.processDirectory(fullPath, inputBasePath, outputBasePath);
      } else if (stat.isFile() && item.toLowerCase().endsWith(".asr")) {
        this.processFile(fullPath, inputBasePath, outputBasePath);
      }
    }
  }

  public static convertFolder(inputPath: string, outputPath: string): void {
    if (!existsSync(inputPath)) {
      throw new Error(`Input folder does not exist: ${inputPath}`);
    }

    this.ensureDirectoryExists(outputPath);

    try {
      this.processDirectory(inputPath, inputPath, outputPath);
    } catch (error) {
      console.error("Error during ASR folder conversion:", error);
      throw error;
    }
  }
}

export default AsrFolderConverter;
