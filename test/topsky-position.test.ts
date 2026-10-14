import test from "node:test";
import assert from "node:assert/strict";

import { readAxis, readLatLon, readPositionToken } from "../src/commands/converter/topsky/topsky-position";

// Every coordinate form the TopSky Developer Guide's "Coordinate formats" lists, worked by hand.

const close = (actual: number | null | undefined, expected: number) => {
  assert.ok(actual !== null && actual !== undefined && Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
};

test("a latitude or longitude field is read in every form the guide lists", () => {
  close(readAxis("N051.30.00.000", "lat"), 51.5);
  close(readAxis("051.30.00.000N", "lat"), 51.5);
  close(readAxis("+51.5", "lat"), 51.5);
  close(readAxis("-0.5", "lon"), -0.5);
  close(readAxis("51.5N", "lat"), 51.5);
  close(readAxis("N51.5", "lat"), 51.5);
  close(readAxis("51°N", "lat"), 51);
  close(readAxis("51°30'N", "lat"), 51.5);
  close(readAxis("N51°30'15\"", "lat"), 51 + 30 / 60 + 15 / 3600);
  close(readAxis("5130N", "lat"), 51.5);
  close(readAxis("N513015", "lat"), 51 + 30 / 60 + 15 / 3600);
  close(readAxis("W00030", "lon"), -0.5);
  close(readAxis("0003015.5W", "lon"), -(30 / 60 + 15.5 / 3600));
  close(readAxis("E001", "lon"), 1);
});

test("a field with the wrong hemisphere, out of range or not a coordinate is not read", () => {
  assert.equal(readAxis("W051.30.00.000", "lat"), null);
  assert.equal(readAxis("N91", "lat"), null);
  assert.equal(readAxis("W181", "lon"), null);
  assert.equal(readAxis("N5161", "lat"), null);
  assert.equal(readAxis("DET", "lat"), null);
  assert.equal(readLatLon("DET", "5500"), null);
});

test("a sector-file pair converts exactly as the ESE reader converts it", () => {
  assert.deepEqual(readLatLon("N051.18.18.000", "W000.27.41.000"), { lat: 51 + 18 / 60 + 18 / 3600, lon: -(27 / 60 + 41 / 3600) });
});

test("a <position> token is read as a packed latitude and longitude", () => {
  assert.deepEqual(readPositionToken("51N001W"), { lat: 51, lon: -1 });
  assert.deepEqual(readPositionToken("N51W001"), { lat: 51, lon: -1 });
  assert.deepEqual(readPositionToken("5130N00030W"), { lat: 51.5, lon: -0.5 });
  const seconds = readPositionToken("N513015E0003015");
  close(seconds?.lat, 51 + 30 / 60 + 15 / 3600);
  close(seconds?.lon, 30 / 60 + 15 / 3600);
  assert.equal(readPositionToken("5130N001W"), null, "the two halves carry different units");
});

test("a <position> token is read as an ARINC 424 short form, the letter naming both hemispheres", () => {
  assert.deepEqual(readPositionToken("5740N"), { lat: 57, lon: -40 });
  assert.deepEqual(readPositionToken("57N40"), { lat: 57, lon: -140 });
  assert.deepEqual(readPositionToken("N5740"), { lat: 57.5, lon: -40 });
  assert.deepEqual(readPositionToken("5N740"), { lat: 57.5, lon: -140 });
  assert.deepEqual(readPositionToken("H6030"), { lat: 60.5, lon: -30 });
  assert.deepEqual(readPositionToken("5740E"), { lat: 57, lon: 40 });
  assert.deepEqual(readPositionToken("5740S"), { lat: -57, lon: 40 });
  assert.deepEqual(readPositionToken("5740W"), { lat: -57, lon: -40 });
  assert.equal(readPositionToken("BIGNO"), null);
});
