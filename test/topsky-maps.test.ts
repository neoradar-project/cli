import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import logger from "../src/helper/logger";
import { runTopSkyPipeline, TOPSKY_FOLDER } from "../src/commands/converter/topsky";

// The maps stage, pinned on lines of the UK vAcc's TopSkyMaps.txt and TopSkySettings.txt. Each
// test is named for the defect it catches.

interface Run {
  files: string[];
  features: Record<string, GeoJSON.Feature[]>;
  warnings: string[];
}

async function convert(files: Record<string, string[]>): Promise<Run> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-topsky-maps-"));
  const warnings: string[] = [];
  const original = logger.warn;
  logger.warn = ((message: unknown) => {
    warnings.push(String(message));
    return logger;
  }) as typeof logger.warn;
  try {
    const folder = path.join(root, TOPSKY_FOLDER);
    const datasets = path.join(root, "package", "datasets");
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(datasets, { recursive: true });
    for (const [name, lines] of Object.entries(files)) {
      fs.writeFileSync(path.join(folder, name), lines.join("\r\n") + "\r\n", "utf8");
    }

    await runTopSkyPipeline(root, { timezone: "UTC", only: ["maps"] });

    const written = fs
      .readdirSync(datasets, { recursive: true, encoding: "utf8" })
      .map((file) => file.replace(/\\/g, "/"))
      .filter((file) => file.endsWith(".geojson"))
      .sort();
    const features: Record<string, GeoJSON.Feature[]> = {};
    for (const file of written) {
      features[file] = (
        JSON.parse(fs.readFileSync(path.join(datasets, file), "utf8")) as GeoJSON.FeatureCollection
      ).features;
    }
    return { files: written, features, warnings };
  } finally {
    logger.warn = original;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// TopSkyMaps.txt 9276 to 9293.
const EGD013 = [
  "//Drawn as a map due to OCAS interaction",
  "MAP:EGD013",
  "COLOR:Active_Map_Type_1",
  "STYLE:solid:1",
  "COORD:N050.34.00.000:W002.45.00.000",
  "COORD:N050.02.00.000:W002.45.00.000",
  "COORD:N050.02.00.000:W002.58.00.000",
  "COORD:N050.08.00.000:W003.04.30.000",
  "COORD:N050.25.00.000:W003.17.30.000",
  "COORD:N050.30.00.000:W003.17.30.000",
  "COORD:N050.34.00.000:W003.05.00.000",
  "COORDLINE",
  "ACTIVE:0101:0329:1234:0800:1700",
  "ACTIVE:0330:1026:1234:0700:1600",
  "ACTIVE:1027:1231:1234:0800:1700",
  "ACTIVE:AUP:EGD013",
];

// The end of the EGVN VRPs map, which draws symbols only, and the map that follows it.
const EGVN_VRPS_THEN_EGD012 = [
  "MAP:EGVN VRPs",
  "FOLDER:VRPs",
  "COLOR:Active_Map_Type_9",
  "SYMBOL:VRP:N051.43.30.000:W001.32.48.000",
  "SYMBOL:VRP:N051.48.24.000:W001.38.12.000",
  "ACTIVE:ID:LFR,LFL,LFF:*:*:*",
  "",
  "//Drawn as a map due to OCAS interaction",
  "MAP:EGD012",
  "COLOR:Active_Map_Type_1",
  "STYLE:solid:1",
  "COORD:N050.42.20.002:W002.45.00.000",
  "COORD:N050.34.00.001:W002.45.00.000",
  "COORD:N050.34.00.001:W003.04.59.999",
  "COORDLINE",
  "ACTIVE:AUP:EGD012",
];

// Lines of TopSkySettings.txt 62 to 74 and its valueless line 100, then the first of its login
// callsign sections.
const SETTINGS = [
  "//Colour settings",
  "//Danger area (red)",
  "Color_Active_Map_Type_1=120,0,0",
  "//ARTCC High (Grey on NERC)",
  "Color_Active_Map_Type_2=80,80,80",
  "//STARs (RMA Lines)",
  "Color_Active_Map_Type_4=120,120,120",
  "//OCAS infill",
  "Color_Active_Map_Type_6=55,55,57",
  "Color_CPDLC_Discarded",
  "[LON_]",
  "Airspace_ASSR_Type=1",
];

// TopSkyMaps.txt 4560 to 4568.
const DOVER_SCALE_2 = [
  "MAP:Dover Scale - 2",
  "FOLDER:Scale Markers",
  "COLOR:Active_Map_Type_4",
  "STYLE:solid:1",
  "LINE:N050.38.42.561:E001.39.19.753:N050.45.16.196:E001.51.15.519:",
  "LINE:N050.39.18.787:E001.38.30.092:N050.38.06.335:E001.40.09.414:",
  "LINE:N050.42.35.605:E001.44.27.500:N050.41.23.153:E001.46.06.937:",
  "LINE:N050.45.52.422:E001.50.25.743:N050.44.39.970:E001.52.05.296:",
  "ACTIVE:ID:LSU:*:*:*",
];

// TopSkyMaps.txt 1591 to 1626, the polygon shortened to its first and last vertices.
const COTSWOLD_OCAS = [
  "MAP:Cotswold CTA 17 OCAS",
  "FOLDER:Conditional Airspace",
  "STYLE:solid:1",
  "LAYER:-1",
  "ASRDATA:NERC",
  "COLOR:::Active_Map_Type_6",
  "COORD:N052.50.46.000:W002.45.29.000",
  "COORD:N052.32.53.000:W002.30.11.000",
  "COORD:N052.17.02.000:W002.12.51.000",
  "COORD:N052.48.52.000:W002.45.22.000",
  "COORD:N052.50.46.000:W002.45.29.000",
  "COORDPOLY:100",
  "COLOR:Active_Map_Type_2",
  "ACTIVE:0101:0329:12345:0900:1700",
  "LINE:N052.17.02.000:W002.12.51.000:N052.06.48.000:W002.01.48.000",
  "LINE:N052.06.48.000:W002.01.48.000:N051.57.03.000:W002.16.33.000",
];

function lineColour(feature: GeoJSON.Feature): unknown {
  return feature.properties?.lineStyle?.color;
}

test("a map with ACTIVE lines and no FOLDER is written to the AUTO folder rather than dropped", async () => {
  const run = await convert({ "TopSkyMaps.txt": EGD013, "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(run.files, ["maps/auto.geojson"]);
  const [feature] = run.features["maps/auto.geojson"];
  assert.equal(feature.geometry.type, "LineString");
  // The properties the item row is built from.
  assert.equal(feature.properties?.name, "EGD013");
  assert.equal(feature.properties?.type, "AUTO");
  assert.equal(feature.properties?.uuid, "egd013-auto");
  assert.deepEqual(run.warnings, []);
});

test("a folderless map after a map that drew nothing does not take that map's folder", async () => {
  const run = await convert({ "TopSkyMaps.txt": EGVN_VRPS_THEN_EGD012, "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(run.files, ["maps/auto.geojson", "maps/vrps.geojson"]);
  assert.deepEqual(run.features["maps/auto.geojson"].map((feature) => feature.properties?.uuid), ["egd012-auto"]);
  assert.ok(run.features["maps/vrps.geojson"].every((feature) => feature.properties?.uuid === "egvn-vrps-vrps"));
});

test("a map with neither a FOLDER nor an ACTIVE line is refused with a warning naming it", async () => {
  const manual = EGD013.filter((line) => !line.startsWith("ACTIVE"));
  const run = await convert({ "TopSkyMaps.txt": manual, "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(run.files, []);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /TopSkyMaps\.txt:2: /);
  assert.match(run.warnings[0], /EGD013/);
  assert.match(run.warnings[0], /no FOLDER/);
});

test("a plugin colour set in TopSkySettings.txt is written rather than white", async () => {
  const run = await convert({ "TopSkyMaps.txt": DOVER_SCALE_2, "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [120, 120, 120]);
  assert.deepEqual(run.warnings, []);
});

test("a coordinate line's plugin colour is written rather than black", async () => {
  const run = await convert({ "TopSkyMaps.txt": EGD013, "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(lineColour(run.features["maps/auto.geojson"][0]), [120, 0, 0]);
});

test("TopSkySettingsLocal.txt overrides TopSkySettings.txt", async () => {
  const run = await convert({
    "TopSkyMaps.txt": DOVER_SCALE_2,
    "TopSkySettings.txt": SETTINGS,
    "TopSkySettingsLocal.txt": ["Color_Active_Map_Type_4=10,20,30"],
  });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [10, 20, 30]);
});

test("a COLORDEF overrides the settings file's colour of the same name", async () => {
  const run = await convert({
    "TopSkyMaps.txt": ["COLORDEF:Active_Map_Type_4:1:2:3", ...DOVER_SCALE_2],
    "TopSkySettings.txt": SETTINGS,
  });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [1, 2, 3]);
});

test("a plugin colour the settings do not set takes the plugin's default", async () => {
  const run = await convert({ "TopSkyMaps.txt": DOVER_SCALE_2 });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [121, 66, 133]);
  assert.deepEqual(run.warnings, []);
});

test("the plugin default is the COOPANS one when the settings say Setup_COOPANS=1", async () => {
  const run = await convert({
    "TopSkyMaps.txt": DOVER_SCALE_2,
    "TopSkySettings.txt": ["Setup_COOPANS=1"],
  });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [200, 53, 18]);
});

test("a colour name nothing defines writes no colour and warns rather than drawing white", async () => {
  const lines = DOVER_SCALE_2.map((line) => (line.startsWith("COLOR") ? "COLOR:NotAColour" : line));
  const run = await convert({ "TopSkyMaps.txt": lines, "TopSkySettings.txt": SETTINGS });

  const [feature] = run.features["maps/scale-markers.geojson"];
  assert.equal(feature.properties?.lineStyle?.color, undefined);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /TopSkyMaps\.txt:3: /);
  assert.match(run.warnings[0], /NotAColour/);
});

test("a Color_ line inside a login callsign section is not applied and says so", async () => {
  const run = await convert({
    "TopSkyMaps.txt": DOVER_SCALE_2,
    "TopSkySettings.txt": ["[LON_]", "Color_Active_Map_Type_4=9,9,9"],
  });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [121, 66, 133]);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /TopSkySettings\.txt:2: /);
});

test("a settings colour that is not r,g,b warns when a map names it and the default is used", async () => {
  const lines = DOVER_SCALE_2.map((line) => (line.startsWith("COLOR") ? "COLOR:Map_Info" : line));
  const run = await convert({ "TopSkyMaps.txt": lines, "TopSkySettings.txt": ["Color_Map_Info"] });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [217, 217, 216]);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /TopSkySettings\.txt:1 /);
});

test("a setting that is no map colour is not a colour a map can name", async () => {
  const lines = DOVER_SCALE_2.map((line) => (line.startsWith("COLOR") ? "COLOR:Assumed" : line));
  const run = await convert({ "TopSkyMaps.txt": lines, "TopSkySettings.txt": ["Color_Assumed=108,245,167"] });

  assert.equal(run.features["maps/scale-markers.geojson"][0].properties?.lineStyle?.color, undefined);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /Assumed/);
});

test("COLOR:::Name sets neither the line nor the fill colour, so the polygon is not black on white", async () => {
  const run = await convert({ "TopSkyMaps.txt": COTSWOLD_OCAS, "TopSkySettings.txt": SETTINGS });

  const [polygon, outline] = run.features["maps/conditional-airspace.geojson"];
  assert.equal(polygon.geometry.type, "Polygon");
  assert.equal(polygon.properties?.lineStyle, undefined);
  assert.deepEqual(polygon.properties?.fillStyle, { backgroundColor: [55, 55, 57] });
  assert.equal(polygon.properties?.uuid, "cotswold-cta-17-ocas-conditional-airspace");
  assert.deepEqual(lineColour(outline), [80, 80, 80]);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /TopSkyMaps\.txt:12: /);
});

test("COLOR:::Name after a COLOR line leaves that line colour in force", async () => {
  const lines = [
    "MAP:Dover Scale - 2",
    "FOLDER:Scale Markers",
    "COLOR:Active_Map_Type_4",
    "COLOR:::Active_Map_Type_6",
    "LINE:N050.38.42.561:E001.39.19.753:N050.45.16.196:E001.51.15.519",
  ];
  const run = await convert({ "TopSkyMaps.txt": lines, "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(lineColour(run.features["maps/scale-markers.geojson"][0]), [120, 120, 120]);
  assert.deepEqual(run.warnings, []);
});

test("lines drawn before a COLOR line keep the colour they were drawn in", async () => {
  const lines = [
    "MAP:Dover Scale - 2",
    "FOLDER:Scale Markers",
    "COLOR:Active_Map_Type_4",
    "LINE:N050.38.42.561:E001.39.19.753:N050.45.16.196:E001.51.15.519",
    "COLOR:Active_Map_Type_2",
    "LINE:N050.39.18.787:E001.38.30.092:N050.38.06.335:E001.40.09.414",
  ];
  const run = await convert({ "TopSkyMaps.txt": lines, "TopSkySettings.txt": SETTINGS });

  const colours = run.features["maps/scale-markers.geojson"].map(lineColour);
  assert.deepEqual(colours, [
    [120, 120, 120],
    [80, 80, 80],
  ]);
});

test("a polygon under a COLOR line naming one colour is filled in that colour, not white", async () => {
  const lines = [
    "COLORDEF:SouthendBuffer:60:14:40",
    "MAP:Southend Buffer Region",
    "FOLDER:Buffers",
    "COLOR:SouthendBuffer",
    "STYLE:solid",
    "COORD:N051.20.48.632:E000.33.38.354",
    "COORD:N051.31.48.274:E000.24.03.403",
    "COORD:N051.34.15.315:E000.24.37.901",
    "COORD:N051.20.54.758:E000.36.19.340",
    "COORDPOLY:100",
    "ACTIVE:ID:MCR,MCL,MCT:*:*:*",
  ];
  const run = await convert({ "TopSkyMaps.txt": lines });

  const [polygon] = run.features["maps/buffers.geojson"];
  assert.deepEqual(lineColour(polygon), [60, 14, 40]);
  assert.deepEqual(polygon.properties?.fillStyle?.color, [60, 14, 40]);
});

test("a LINE with a trailing colon is read rather than dropped", async () => {
  const run = await convert({ "TopSkyMaps.txt": DOVER_SCALE_2, "TopSkySettings.txt": SETTINGS });

  const [feature] = run.features["maps/scale-markers.geojson"];
  assert.equal(feature.geometry.type, "MultiLineString");
  assert.equal((feature.geometry as GeoJSON.MultiLineString).coordinates.length, 4);
  assert.deepEqual(run.warnings, []);
});

test("a COLORDEF inside a map does not end the map", async () => {
  const lines = [
    "MAP:Southend Buffer Region",
    "FOLDER:Buffers",
    "COLORDEF:SouthendBuffer:60:14:40",
    "COLOR:SouthendBuffer",
    "COORD:N051.20.48.632:E000.33.38.354",
    "COORD:N051.31.48.274:E000.24.03.403",
    "COORDLINE",
  ];
  const run = await convert({ "TopSkyMaps.txt": lines });

  assert.deepEqual(run.files, ["maps/buffers.geojson"]);
  assert.equal(run.features["maps/buffers.geojson"][0].properties?.name, "Southend Buffer Region");
  assert.deepEqual(run.warnings, []);
});

test("an ACTIVE line before the first MAP makes no nameless AUTO map", async () => {
  const lines = ["COORD:N051.20.48.632:E000.33.38.354", "COORD:N051.31.48.274:E000.24.03.403", "COORDLINE", "ACTIVE:1"];
  const run = await convert({ "TopSkyMaps.txt": [...lines, ...DOVER_SCALE_2], "TopSkySettings.txt": SETTINGS });

  assert.deepEqual(run.files, ["maps/scale-markers.geojson"]);
});

test("coordinates left without a COORDLINE and without a colour are written with a warning", async () => {
  const lines = [
    "MAP:EGD013",
    "FOLDER:Conditional Airspace",
    "COORD:N050.34.00.000:W002.45.00.000",
    "COORD:N050.02.00.000:W002.45.00.000",
  ];
  const run = await convert({ "TopSkyMaps.txt": lines });

  assert.equal(run.features["maps/conditional-airspace.geojson"][0].properties?.lineStyle, undefined);
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /TopSkyMaps\.txt:3: /);
});
