"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.destination = destination;
exports.initialBearing = initialBearing;
exports.distanceNm = distanceNm;
exports.intersection = intersection;
exports.crossing = crossing;
exports.arc = arc;
exports.circle = circle;
exports.turn = turn;
exports.turnDirect = turnDirect;
exports.holding = holding;
exports.turnRadiusNm = turnRadiusNm;
exports.groundspeedKts = groundspeedKts;
/**
 * The geometry behind TopSky's computed vertices (COORD_PBD and the other COORD_* lines), on a
 * sphere on which a nautical mile is one minute of arc. Bearings are true, in degrees clockwise
 * from north; every turn and arc carries its last vertex exactly at its end.
 */
const RADIANS = Math.PI / 180;
const NM_PER_RADIAN = 60 / RADIANS;
const METRES_PER_NM = 1852;
const GRAVITY = 9.80665;
// TopSky's turn for a radius given as a groundspeed: rate one, at most 25 degrees of bank.
const RATE_ONE_RADIANS_PER_S = 3 * RADIANS;
const MAX_BANK_RADIANS = 25 * RADIANS;
const toRadians = (degrees) => degrees * RADIANS;
const toDegrees = (radians) => radians / RADIANS;
const normalised = (degrees) => ((degrees % 360) + 360) % 360;
function destination(from, bearingDeg, distanceNm) {
    const φ1 = toRadians(from.lat);
    const λ1 = toRadians(from.lon);
    const θ = toRadians(bearingDeg);
    const δ = distanceNm / NM_PER_RADIAN;
    const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
    const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
    return { lat: toDegrees(φ2), lon: ((toDegrees(λ2) + 540) % 360) - 180 };
}
function initialBearing(from, to) {
    const φ1 = toRadians(from.lat);
    const φ2 = toRadians(to.lat);
    const Δλ = toRadians(to.lon - from.lon);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return normalised(toDegrees(Math.atan2(y, x)));
}
function distanceNm(from, to) {
    const φ1 = toRadians(from.lat);
    const φ2 = toRadians(to.lat);
    const Δφ = φ2 - φ1;
    const Δλ = toRadians(to.lon - from.lon);
    const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * NM_PER_RADIAN;
}
/** Where the bearing from one point meets the bearing from another, ahead of both and within a quarter of the globe; else null. */
function intersection(first, firstBearingDeg, second, secondBearingDeg) {
    const φ1 = toRadians(first.lat);
    const φ2 = toRadians(second.lat);
    const λ1 = toRadians(first.lon);
    const λ2 = toRadians(second.lon);
    const θ13 = toRadians(firstBearingDeg);
    const θ23 = toRadians(secondBearingDeg);
    const δ12 = distanceNm(first, second) / NM_PER_RADIAN;
    if (δ12 === 0)
        return { ...first };
    const clamp = (value) => Math.min(1, Math.max(-1, value));
    const θa = Math.acos(clamp((Math.sin(φ2) - Math.sin(φ1) * Math.cos(δ12)) / (Math.sin(δ12) * Math.cos(φ1))));
    const θb = Math.acos(clamp((Math.sin(φ1) - Math.sin(φ2) * Math.cos(δ12)) / (Math.sin(δ12) * Math.cos(φ2))));
    const θ12 = Math.sin(λ2 - λ1) > 0 ? θa : 2 * Math.PI - θa;
    const θ21 = Math.sin(λ2 - λ1) > 0 ? 2 * Math.PI - θb : θb;
    const α1 = signedAngle(θ13 - θ12);
    const α2 = signedAngle(θ21 - θ23);
    // Both along the line joining the points: no one point where they meet.
    if (Math.abs(Math.sin(α1)) < 1e-12 && Math.abs(Math.sin(α2)) < 1e-12)
        return null;
    if (Math.sin(α1) * Math.sin(α2) < 0)
        return null;
    const α3 = Math.acos(clamp(-Math.cos(α1) * Math.cos(α2) + Math.sin(α1) * Math.sin(α2) * Math.cos(δ12)));
    const δ13 = Math.atan2(Math.sin(δ12) * Math.sin(α1) * Math.sin(α2), Math.cos(α2) + Math.cos(α1) * Math.cos(α3));
    const met = destination(first, firstBearingDeg, δ13 * NM_PER_RADIAN);
    // Great circles meet twice; the crossing beyond a quarter of the globe is the far one, behind a map's reach.
    if (δ13 > Math.PI / 2 || distanceNm(second, met) / NM_PER_RADIAN > Math.PI / 2)
        return null;
    return met;
}
/** The first point ahead on the bearing from a point that is the radius from the centre; null when the path misses the circle. */
function crossing(from, bearingDeg, centre, radiusNm) {
    const δ13 = distanceNm(from, centre) / NM_PER_RADIAN;
    const θ13 = toRadians(initialBearing(from, centre));
    const θ12 = toRadians(bearingDeg);
    const r = radiusNm / NM_PER_RADIAN;
    const crossTrack = Math.asin(Math.sin(δ13) * Math.sin(θ13 - θ12));
    if (Math.abs(crossTrack) > r)
        return null;
    const alongTrack = Math.sign(Math.cos(θ13 - θ12) || 1) * Math.acos(Math.min(1, Math.cos(δ13) / Math.cos(crossTrack)));
    const halfChord = Math.acos(Math.min(1, Math.cos(r) / Math.cos(crossTrack)));
    const ahead = [alongTrack - halfChord, alongTrack + halfChord].filter((distance) => distance >= 0);
    if (ahead.length === 0)
        return null;
    return destination(from, bearingDeg, Math.min(...ahead) * NM_PER_RADIAN);
}
/** The bearings from the start, clockwise or not, a vertex every spacing degrees, the end last. */
function sweep(startDeg, endDeg, clockwise, spacingDeg) {
    const span = clockwise ? normalised(endDeg - startDeg) : normalised(startDeg - endDeg);
    const total = span === 0 ? 360 : span;
    const bearings = [];
    for (let turned = 0; turned < total - 1e-9; turned += spacingDeg)
        bearings.push(startDeg + (clockwise ? turned : -turned));
    bearings.push(startDeg + (clockwise ? total : -total));
    return bearings;
}
/** COORD_AF: an arc around the centre from one bearing to another. */
function arc(centre, radiusNm, spacingDeg, startDeg, clockwise, endDeg) {
    return sweep(startDeg, endDeg, clockwise, spacingDeg).map((bearing) => destination(centre, bearing, radiusNm));
}
/** COORD_CIRCLE: a closed ring around the centre from north, clockwise. */
function circle(centre, radiusNm, spacingDeg) {
    return arc(centre, radiusNm, spacingDeg, 0, true, 0);
}
/**
 * COORD_TURN: the turn from a point flying a track, by a signed change (negative to the left),
 * the start left out as it is the point already defined.
 */
function turn(from, radiusNm, spacingDeg, initialTrackDeg, changeDeg) {
    if (changeDeg === 0)
        return [];
    const right = changeDeg > 0;
    const centre = destination(from, initialTrackDeg + (right ? 90 : -90), radiusNm);
    const start = initialTrackDeg + (right ? -90 : 90);
    const total = Math.min(Math.abs(changeDeg), 360);
    const bearings = [];
    for (let turned = spacingDeg; turned < total - 1e-9; turned += spacingDeg)
        bearings.push(start + (right ? turned : -turned));
    bearings.push(start + (right ? total : -total));
    return bearings.map((bearing) => destination(centre, bearing, radiusNm));
}
/**
 * COORD_DF: the turn from a point flying a course until the target is ahead, then the target.
 * "E" turns the shorter way. Null when the target lies inside the turn, which never reaches it.
 */
function turnDirect(from, initialCourseDeg, direction, radiusNm, spacingDeg, to) {
    const relative = signedAngle(toRadians(initialBearing(from, to) - initialCourseDeg));
    const right = direction === "R" || (direction === "E" && relative >= 0);
    const centre = destination(from, initialCourseDeg + (right ? 90 : -90), radiusNm);
    const δ = distanceNm(centre, to) / NM_PER_RADIAN;
    const r = radiusNm / NM_PER_RADIAN;
    if (δ <= r)
        return null;
    // The angle at the centre between the target and the point the turn leaves the circle.
    const offset = toDegrees(Math.acos(Math.tan(r) / Math.tan(δ)));
    const towards = initialBearing(centre, to);
    const start = initialCourseDeg + (right ? -90 : 90);
    const leave = right ? towards - offset : towards + offset;
    const change = right ? normalised(leave - start) : -normalised(start - leave);
    return [...turn(from, radiusNm, spacingDeg, initialCourseDeg, change === 0 ? 0 : change), { ...to }];
}
/**
 * COORD_HM: a holding pattern from its fix: the turn onto the outbound leg, the outbound leg, the
 * turn onto the inbound leg, and the inbound leg back to the fix, turning to the given side.
 */
function holding(fix, inboundDeg, direction, lengthNm, radiusNm, spacingDeg) {
    const side = direction === "R" ? 90 : -90;
    const inboundStart = destination(fix, inboundDeg + 180, lengthNm);
    const outboundEnd = destination(inboundStart, inboundDeg + side, 2 * radiusNm);
    const fixTurnCentre = destination(fix, inboundDeg + side, radiusNm);
    const endTurnCentre = destination(inboundStart, inboundDeg + side, radiusNm);
    const clockwise = direction === "R";
    const halfTurn = (centre, from) => arc(centre, radiusNm, spacingDeg, from, clockwise, from + (clockwise ? 180 : -180));
    return [
        ...halfTurn(fixTurnCentre, inboundDeg - side),
        outboundEnd,
        ...halfTurn(endTurnCentre, inboundDeg + side).slice(1),
        { ...fix },
    ];
}
/** A turn radius from a groundspeed: rate one, unless that needs more than 25 degrees of bank. */
function turnRadiusNm(groundspeedKts) {
    const speed = (groundspeedKts * METRES_PER_NM) / 3600;
    const rateOne = speed / RATE_ONE_RADIANS_PER_S;
    const bankLimited = (speed * speed) / (GRAVITY * Math.tan(MAX_BANK_RADIANS));
    return Math.max(rateOne, bankLimited) / METRES_PER_NM;
}
/** The groundspeed whose turn radius this is, the inverse of turnRadiusNm. */
function groundspeedKts(radiusNm) {
    const radius = radiusNm * METRES_PER_NM;
    const rateOne = radius * RATE_ONE_RADIANS_PER_S;
    const bankLimited = Math.sqrt(radius * GRAVITY * Math.tan(MAX_BANK_RADIANS));
    return (Math.min(rateOne, bankLimited) * 3600) / METRES_PER_NM;
}
// An angle in radians into (-pi, pi].
function signedAngle(radians) {
    let angle = radians % (2 * Math.PI);
    if (angle <= -Math.PI)
        angle += 2 * Math.PI;
    if (angle > Math.PI)
        angle -= 2 * Math.PI;
    return angle;
}
//# sourceMappingURL=topsky-coord-geometry.js.map