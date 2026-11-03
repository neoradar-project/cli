import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toMercator } from "@turf/projection";

import { containsPoint, PlanarPoint, PlanarSegment, polygonize, signedArea } from "../src/helper/polygonize";
import { buildCasDataset, CasSourceDocument, prepareControlledAirspace, readCasSource } from "../src/commands/converter/cas";
import { CLI_ROOT, resolveRepo } from "./sibling-repos";

const m = (lat: number, lon: number): PlanarPoint => toMercator([lon, lat]) as PlanarPoint;
const seg = (a: PlanarPoint, b: PlanarPoint): PlanarSegment => [a, b];

// A 2 by 1 degree box near 51N split down the middle at 1W, drawn as a sector file draws one: out of order,
// a shared edge twice, one segment reversed, and a dangling line.
const sw = m(51, -2), se = m(51, 0), ne = m(52, 0), nw = m(52, -2), sMid = m(51, -1), nMid = m(52, -1);
const splitBox: PlanarSegment[] = [
  seg(sMid, nMid), seg(sw, sMid), seg(nMid, nw), seg(se, ne), seg(sMid, se), seg(nw, sw), seg(ne, nMid), seg(nMid, sMid),
  seg(ne, m(52.5, 0.5)),
];

test("polygonize: a box split by a line drawn twice, with a dangle, encloses two faces", () => {
  const faces = polygonize(splitBox);
  assert.equal(faces.length, 2);
  for (const face of faces) assert.ok(signedArea(face[0]) > 0);
  assert.ok(faces.some((face) => containsPoint(face, m(51.5, -1.5))));
  assert.ok(faces.some((face) => containsPoint(face, m(51.5, -0.5))));
});

test("polygonize: a line ending on another's middle splits the face it crosses", () => {
  const box = [seg(sw, se), seg(se, ne), seg(ne, nw), seg(nw, sw)];
  const faces = polygonize([...box, seg(m(51.5, -2), m(51.5, 0))]);
  assert.equal(faces.length, 2);
});

test("polygonize: two lines crossing inside a box make four faces", () => {
  const box = [seg(sw, se), seg(se, ne), seg(ne, nw), seg(nw, sw)];
  const faces = polygonize([...box, seg(m(51.5, -2), m(51.5, 0)), seg(sMid, nMid)]);
  assert.equal(faces.length, 4);
});

test("polygonize: a ring inside another that touches it nowhere is a hole in it and a face of its own", () => {
  const box = [seg(sw, se), seg(se, ne), seg(ne, nw), seg(nw, sw)];
  const a = m(51.4, -1.4), b = m(51.4, -0.6), c = m(51.6, -0.6), d = m(51.6, -1.4);
  const faces = polygonize([...box, seg(a, b), seg(b, c), seg(c, d), seg(d, a)]);
  assert.equal(faces.length, 2);
  const outer = faces.find((face) => face.length === 2)!;
  assert.ok(!containsPoint(outer, m(51.5, -1)));
  assert.ok(containsPoint(outer, m(51.2, -1)));
  assert.ok(faces.some((face) => face.length === 1 && containsPoint(face, m(51.5, -1))));
});

test("polygonize: lines that close no ring enclose nothing", () => {
  assert.deepEqual(polygonize([seg(sw, se), seg(se, ne)]), []);
});

const source = (volumes: CasSourceDocument["airspace"][number]["volumes"], name = "Test CTA"): CasSourceDocument => ({
  airspace: [{ name, source: "the test", volumes }],
});

test("buildCasDataset: each volume takes the face its point lies in, with its own limits", () => {
  const groups = new Map([["Test CTA", splitBox]]);
  const { dataset, warnings } = buildCasDataset(
    source([
      { part: "TEST CTA 1", at: [51.5, -1.5], class: "D", lower: { value: 1500, uom: "FT" }, upper: { value: 3500, uom: "FT" } },
      { part: "TEST CTA 2", at: [51.5, -0.5], class: "A", lower: { value: 65, uom: "FL" }, upper: { value: 195, uom: "FL" } },
    ]),
    groups,
    "test.sct"
  );
  assert.deepEqual(warnings, []);
  assert.equal(dataset.features.length, 2);
  const west = dataset.features.find((f) => f.properties.name === "TEST CTA 1")!;
  assert.ok(containsPoint(west.geometry.coordinates, m(51.5, -1.5)));
  assert.deepEqual(west.properties.lower, { value: 1500, uom: "FT" });
  assert.equal(west.properties.airspace, "Test CTA");
  assert.equal(dataset.features.find((f) => f.properties.name === "TEST CTA 2")!.properties.class, "A");
});

test("buildCasDataset: one volume with no point over a group of several faces is refused, never given to every face", () => {
  assert.throws(
    () => buildCasDataset(source([{ class: "D", lower: { uom: "SFC" }, upper: { value: 2500, uom: "FT" } }]), new Map([["Test CTA", splitBox]]), "test.sct"),
    /"Test CTA" draws 2 faces and its volume has no point/
  );
});

test("buildCasDataset: one volume with no point takes the one face its group draws", () => {
  const box = [seg(sw, se), seg(se, ne), seg(ne, nw), seg(nw, sw)];
  const { dataset } = buildCasDataset(source([{ class: "D", lower: { uom: "SFC" }, upper: { value: 2500, uom: "FT" } }]), new Map([["Test CTA", box]]), "test.sct");
  assert.equal(dataset.features.length, 1);
  assert.equal(dataset.features[0].properties.name, "Test CTA");
});

test("buildCasDataset: a face no volume claims is left out and named", () => {
  const { dataset, warnings } = buildCasDataset(
    source([{ part: "WEST", at: [51.5, -1.5], class: "D", lower: { uom: "SFC" }, upper: { value: 2500, uom: "FT" } }]),
    new Map([["Test CTA", splitBox]]),
    "test.sct"
  );
  assert.equal(dataset.features.length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Test CTA.*has no volume/);
});

test("buildCasDataset: a name the sector file does not draw, a point in no face and two volumes in one face are refused", () => {
  const groups = new Map([["Test CTA", splitBox]]);
  const limits = { class: "D", lower: { uom: "SFC" as const }, upper: { value: 2500, uom: "FT" as const } };
  assert.throws(() => buildCasDataset(source([limits], "Nowhere CTA"), groups, "test.sct"), /"Nowhere CTA" is no \[ARTCC HIGH\] or \[ARTCC LOW\] group/);
  assert.throws(() => buildCasDataset(source([{ ...limits, at: [40, 10] }]), groups, "test.sct"), /lies in none of the group's 2 faces/);
  assert.throws(
    () => buildCasDataset(source([{ ...limits, part: "A", at: [51.5, -1.5] }, { ...limits, part: "B", at: [51.6, -1.6] }]), groups, "test.sct"),
    /B and A are in one face/
  );
  assert.throws(() => buildCasDataset(source([limits, { ...limits, at: [51.5, -1.5] }]), groups, "test.sct"), /each needs one/);
});

test("readCasSource: a limit in feet with no value is refused by the schema", () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-cas-"));
  try {
    fs.mkdirSync(path.join(envDir, "data"));
    fs.writeFileSync(
      path.join(envDir, "data", "cas.json"),
      JSON.stringify(source([{ class: "D", lower: { uom: "FT" }, upper: { value: 2500, uom: "FT" } }]))
    );
    assert.throws(() => readCasSource(envDir), /data\/cas.json is refused/);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

test("readCasSource: no data/cas.json is no dataset", () => {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-cas-"));
  try {
    assert.equal(readCasSource(envDir), undefined);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});

const schemasRoot = resolveRepo("schemas");
for (const [vendored, original] of [["cas.schema.json", path.join("data", "cas.schema.json")]]) {
  const file = schemasRoot && path.join(schemasRoot, original);
  test(`the ${vendored} copy the convert checks against is @schemas' file`, { skip: !file || !fs.existsSync(file) }, () => {
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(CLI_ROOT, "src", "definitions", vendored), "utf-8")),
      JSON.parse(fs.readFileSync(file, "utf-8"))
    );
  });
}

// The UK sector source, where it is checked out: every volume of its data/cas.json lands in a face of the sector file.
const uk = process.env.NEORADAR_UK_SECTOR_SOURCE_DIR ?? "";
test("the UK data/cas.json converts with every volume in a face", { skip: !uk || !fs.existsSync(path.join(uk, "data", "cas.json")) }, () => {
  const conversion = prepareControlledAirspace(uk)!;
  const volumes = readCasSource(uk)!.airspace.reduce((count, airspace) => count + airspace.volumes.length, 0);
  assert.ok(conversion.dataset.features.length >= volumes);
});
