import test from "node:test";
import assert from "node:assert/strict";

import { LatLon } from "../src/commands/converter/topsky/topsky-coords";
import {
  arc,
  circle,
  crossing,
  destination,
  groundspeedKts,
  holding,
  intersection,
  turn,
  turnDirect,
  turnRadiusNm,
} from "../src/commands/converter/topsky/topsky-coord-geometry";

// The COORD_* geometry, pinned by values worked by hand on the sphere where a nautical mile is a
// minute of arc: 60 nm along a meridian or the equator is exactly one degree.

const close = (actual: LatLon | null, expected: [number, number], tolerance = 1e-9) => {
  assert.ok(actual, "a point");
  assert.ok(
    Math.abs(actual!.lat - expected[0]) < tolerance && Math.abs(actual!.lon - expected[1]) < tolerance,
    `${actual!.lat}, ${actual!.lon} is not ${expected[0]}, ${expected[1]}`
  );
};
const all = (actual: LatLon[] | null, expected: [number, number][], tolerance = 1e-9) => {
  assert.ok(actual, "points");
  assert.equal(actual!.length, expected.length, JSON.stringify(actual));
  actual!.forEach((point, index) => close(point, expected[index], tolerance));
};
const at = (lat: number, lon: number): LatLon => ({ lat, lon });

test("a bearing and distance lands a degree away along a meridian or the equator", () => {
  close(destination(at(50, 0), 0, 60), [51, 0]);
  close(destination(at(0, 0), 90, 60), [0, 1]);
  close(destination(at(0, 0), 180, 60), [-1, 0]);
});

test("two bearings meet where both great circles cross, and not behind either point", () => {
  // From the equator at 45 degrees, tan(lat) = tan(45) * sin(1 degree) at one degree of longitude.
  close(intersection(at(0, 0), 45, at(0, 2), 315), [0.999847726077249, 1]);
  // A course east from the origin meets the radial south from N1 E1 on the meridian E1.
  close(intersection(at(0, 0), 90, at(1, 1), 180), [0, 1]);
  assert.equal(intersection(at(0, 0), 315, at(0, 2), 45), null, "two bearings pointing apart never meet ahead");
  assert.equal(intersection(at(0, 0), 270, at(0, 2), 90), null, "two bearings along the line joining them meet at no one point");
});

test("a bearing crosses a circle at its first crossing ahead, from outside or inside", () => {
  close(crossing(at(0, 0), 90, at(0, 2), 60), [0, 1]);
  close(crossing(at(0, 0), 90, at(0, 0), 60), [0, 1]);
  assert.equal(crossing(at(0, 0), 0, at(0, 2), 30), null, "a path that misses the circle");
});

test("a circle is a closed ring from north, clockwise", () => {
  all(circle(at(0, 0), 60, 90), [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 0]]);
});

test("an arc runs from its start to its end bearing either way, its end always a vertex", () => {
  // destination(0,0, 45, 60): asin(sin 1 cos 45) and atan2(sin 45 sin 1, cos 1).
  const middle: [number, number] = [0.707088830476057, 0.7071426817872533];
  all(arc(at(0, 0), 60, 45, 0, true, 90), [[1, 0], middle, [0, 1]]);
  all(arc(at(0, 0), 60, 45, 90, false, 0), [[0, 1], middle, [1, 0]]);
  const uneven = arc(at(0, 0), 60, 45, 0, true, 100);
  assert.equal(uneven.length, 4);
  close(uneven[3], [destination(at(0, 0), 100, 60).lat, destination(at(0, 0), 100, 60).lon]);
});

test("a turn from a point swings round the centre abeam it, the start left out", () => {
  // Northbound at the origin: a right turn's centre is N0 E1, a left one's N0 W1.
  all(turn(at(0, 0), 60, 90, 0, 180), [[1, 1], [0, 2]]);
  all(turn(at(0, 0), 60, 90, 0, -180), [[1, -1], [0, -2]]);
});

test("a turn direct leaves the circle on the tangent to the point, then reaches it", () => {
  // Northbound, right, centre N0 E1, target two radii east of it: the tangent is about 60 degrees short of it.
  const right = turnDirect(at(0, 0), 0, "R", 60, 30, at(0, 3));
  assert.equal(right?.length, 5, JSON.stringify(right));
  close(right![2], [1, 1]);
  close(right![4], [0, 3]);
  assert.deepEqual(turnDirect(at(0, 0), 0, "E", 60, 30, at(0, 3)), right, "the shorter way to a point east is right");
  assert.ok(turnDirect(at(0, 0), 0, "L", 60, 30, at(0, 3))!.length > right!.length, "forced left, the turn is longer");
  assert.equal(turnDirect(at(0, 0), 0, "R", 60, 30, at(0, 1.5)), null, "a point inside the turn is never reached");
});

test("a holding pattern runs from its fix round both turns and back to it", () => {
  // Inbound 090 to the origin, right turns of 30 nm, 60 nm legs: the outbound leg is a degree south.
  // destination(S0.5 E0, 90, 30): asin(sin -0.5 cos 0.5) and atan2(sin 0.5 cos 0.5, cos 0.5 - sin -0.5 sin lat).
  all(
    holding(at(0, 0), 90, "R", 60, 30, 90),
    [[0, 0], [-0.4999809610488111, 0.5000190382262163], [-1, 0], [-1, -1], [-0.4999809610488111, -1.5000190382262163], [0, -1], [0, 0]],
    1e-9
  );
  const left = holding(at(0, 0), 90, "L", 60, 30, 90);
  close(left[2], [1, 0]);
  close(left[3], [1, -1]);
});

test("a radius from a groundspeed is rate one up to 25 degrees of bank, then bank limited", () => {
  // Rate one: V / (3 degrees a second), 120 / (60 pi) nm. At 250 kt: V^2 / (g tan 25).
  assert.ok(Math.abs(turnRadiusNm(120) - 0.6366197723675814) < 1e-9);
  assert.ok(Math.abs(turnRadiusNm(250) - 1.95309233071579) < 1e-9);
  assert.ok(Math.abs(groundspeedKts(0.6366197723675814) - 120) < 1e-9);
  assert.ok(Math.abs(groundspeedKts(1.95309233071579) - 250) < 1e-9);
});
