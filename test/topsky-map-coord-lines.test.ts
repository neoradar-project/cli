import test from "node:test";
import assert from "node:assert/strict";

import { fromMercator } from "../src/commands/converter/topsky/topsky-coords";
import { runMaps } from "./topsky-map-run";

// The eleven COORD_* lines read from a maps file into the vertices of the next COORDLINE or
// COORDPOLY. The UK file uses none, so the lines are small hand-written cases in the guide's
// syntax, placed where 60 nm along a meridian or the equator is one degree.

const MAP = ["MAP:Test", "FOLDER:Test", "COLOR:Active_Map_Type_3"];

async function verticesOf(lines: string[], datasets: Parameters<typeof runMaps>[2] = {}) {
  const run = await runMaps([...MAP, ...lines], {}, datasets);
  const feature = run.layers["maps/test.geojson"]?.features[0];
  const coordinates = feature ? (feature.geometry as GeoJSON.LineString | GeoJSON.Polygon).coordinates : [];
  const ring = (feature?.geometry.type === "Polygon" ? (coordinates as number[][][])[0] : (coordinates as number[][])) ?? [];
  return { vertices: ring.map((point) => fromMercator([point[0], point[1]])), warnings: run.warnings, type: feature?.geometry.type };
}

const near = (actual: { lat: number; lon: number }[], expected: [number, number][]) => {
  assert.equal(actual.length, expected.length, JSON.stringify(actual));
  actual.forEach((point, index) => {
    assert.ok(Math.abs(point.lat - expected[index][0]) < 1e-7 && Math.abs(point.lon - expected[index][1]) < 1e-7, `${JSON.stringify(point)} is not ${expected[index]}`);
  });
};

test("COORD_PBD and COORD_FC add a point at a bearing and distance, from a point or from the last vertex", async () => {
  const { vertices } = await verticesOf(["COORD:N050.00.00.000:E000.00.00.000", "COORD_PBD:N050.00.00.000:E000.00.00.000:0:60", "COORD_FC:180:120", "COORDLINE"]);

  near(vertices, [[50, 0], [51, 0], [49, 0]]);
});

test("a position in a COORD_* line may be a name the sector file holds", async () => {
  const fix = { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [0, 0] }, properties: { name: "NULLA" } };
  const { vertices } = await verticesOf(["COORD_PBD:NULLA:90:60", "COORD_CIRCLE:NULLA:60:90", "COORDLINE"], { fix: [fix] });

  near(vertices, [[0, 1], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 0]]);
});

test("COORD_PBX meets two bearings, COORD_CR a course and a radial, COORD_FD a bearing and a circle", async () => {
  const { vertices } = await verticesOf([
    "COORD_PBX:0:0:45:0:2:315",
    "COORD:0:0",
    "COORD_CR:90:1:1:180",
    "COORD:0:0",
    "COORD_FD:90:0:2:60",
    "COORDLINE",
  ]);

  near(vertices, [[0.999847726077249, 1], [0, 0], [0, 1], [0, 0], [0, 1]]);
});

test("COORD_AF draws an arc either way, and COORD_TURN a turn from the last vertex", async () => {
  const arcs = await verticesOf(["COORD_AF:0:0:60:90:0:>:90", "COORDLINE"]);
  near(arcs.vertices, [[1, 0], [0, 1]]);

  const turns = await verticesOf(["COORD:0:0", "COORD_TURN:60:90:0:-180", "COORDLINE"]);
  near(turns.vertices, [[0, 0], [1, -1], [0, -2]]);
});

test("COORD_DF turns direct to a point, and COORD_HM draws a holding pattern from its fix", async () => {
  const direct = await verticesOf(["COORD:0:0", "COORD_DF:0:E:60:30:0:3", "COORDLINE"]);
  assert.equal(direct.vertices.length, 6);
  near([direct.vertices[3], direct.vertices[5]], [[1, 1], [0, 3]]);

  const hold = await verticesOf(["COORD_HM:0:0:90:R:60:30:90", "COORDPOLY:0"]);
  assert.equal(hold.type, "Polygon");
  assert.equal(hold.vertices.length, 7);
  near([hold.vertices[0], hold.vertices[2], hold.vertices[3], hold.vertices[5], hold.vertices[6]], [[0, 0], [-1, 0], [-1, -1], [0, -1], [0, 0]]);
});

test("COORD_HM takes a leg in minutes at the groundspeed its radius in knots gives", async () => {
  // 120 kt is a rate one radius of 120 / (60 pi) nm; one minute at 120 kt is 2 nm.
  const { vertices } = await verticesOf(["COORD_HM:0:0:90:R:1MIN:120KTS:90", "COORDLINE"]);

  const radius = 120 / (60 * Math.PI) / 60;
  near([vertices[2], vertices[3], vertices[5]], [[-2 * radius, 0], [-2 * radius, -2 / 60], [0, -2 / 60]]);
});

test("COORD_LIST reads each entry as a latitude and longitude pair or a position", async () => {
  const fix = { type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [0, 0] }, properties: { name: "NULLA" } };
  const { vertices } = await verticesOf(["COORD_LIST:;:,:N050.00.00.000,E000.00.00.000;NULLA;51,1", "COORDLINE"], { fix: [fix] });

  near(vertices, [[50, 0], [0, 0], [51, 1]]);
});

test("a magnetic bearing is warned of and adds no vertex, as the converter has no declination model", async () => {
  const { vertices, warnings } = await verticesOf(["COORD:0:0", "COORD_PBD:0:0:90M:60", "COORD:0:1", "COORDLINE"]);

  near(vertices, [[0, 0], [0, 1]]);
  assert.ok(warnings.some((warning) => /COORD_PBD bearing "90M" is magnetic, and TopSky converts it with the declination its System_MagModel settings choose/.test(warning)), warnings.join("\n"));
});

test("a line that cannot be read is warned of with why, and adds no vertex", async () => {
  const { warnings } = await verticesOf([
    "COORD_FC:90:60",
    "COORD:0:0",
    "COORD_PBD:0:0:90:60:1",
    "COORD_CIRCLE:0:0:60:0",
    "COORD_AF:0:0:60:45:0:?:90",
    "COORD_DF:0:R:60:30:0:1.5",
    "COORD_PBX:0:0:315:0:2:45",
    "COORD_PBD:NOWHERE:90:60",
    "COORD_LIST:;::0,0",
    "COORDLINE",
  ]);

  for (const pattern of [
    /COORD_FC needs a vertex before it in the map to start from/,
    /COORD_PBD needs 4 fields with a latitude and a longitude, or 3 with a position/,
    /COORD_CIRCLE spacing 0 is not from 0.1 to 120 degrees/,
    /COORD_AF direction "\?" is neither > nor </,
    /COORD_DF names a point inside the turn/,
    /COORD_PBX names two bearings that do not meet ahead of both points/,
    /COORD_PBD field "NOWHERE" is neither coordinates nor a name the sector file holds/,
    /COORD_LIST needs one character each/,
  ]) {
    assert.ok(warnings.some((warning) => pattern.test(warning)), `${pattern}\n${warnings.join("\n")}`);
  }
});
