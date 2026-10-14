"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readAxis = readAxis;
exports.readLatLon = readLatLon;
exports.readPositionToken = readPositionToken;
const geo_helper_1 = require("../../../helper/geo-helper");
const HEMISPHERES = {
    lat: { N: 1, S: -1 },
    lon: { E: 1, W: -1 },
};
// Integer degree digits of a packed field: two for a latitude, three for a longitude.
const DEGREE_DIGITS = { lat: 2, lon: 3 };
const LIMIT = { lat: 90, lon: 180 };
const SECTOR_FILE = /^[NSEW]\d{1,3}\.\d{1,2}\.\d{1,2}(\.\d+)?$/i;
const NUMBER = /^\d+(\.\d+)?$/;
// A latitude or a longitude field in any of the guide's forms.
function readAxis(text, axis) {
    const trimmed = (text ?? "").trim();
    if (!trimmed)
        return null;
    const signed = /^[+-]?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : NaN;
    if (Number.isFinite(signed))
        return Math.abs(signed) <= LIMIT[axis] ? signed : null;
    const split = splitHemisphere(trimmed, axis);
    if (!split)
        return null;
    const magnitude = readMagnitude(split.body, axis);
    if (magnitude === null || magnitude > LIMIT[axis])
        return null;
    return split.sign * magnitude;
}
// A latitude field and a longitude field. The sector-file form goes through the ESE reader, so a
// coordinate converts exactly as every other package dataset's does.
function readLatLon(latText, lonText) {
    const lat = (latText ?? "").trim();
    const lon = (lonText ?? "").trim();
    if (SECTOR_FILE.test(lat) && SECTOR_FILE.test(lon) && /^[NS]/i.test(lat) && /^[EW]/i.test(lon)) {
        return geo_helper_1.geoHelper.convertESEGeoCoordinates(lat, lon);
    }
    const latitude = readAxis(lat, "lat");
    const longitude = readAxis(lon, "lon");
    if (latitude === null || longitude === null)
        return null;
    return { lat: latitude, lon: longitude };
}
// A <position> token that is coordinates: a packed latitude and longitude, or an ARINC 424 short
// form. A name is not read here.
function readPositionToken(text) {
    const token = (text ?? "").trim().toUpperCase();
    return readArinc(token) ?? readPacked(token);
}
function splitHemisphere(text, axis) {
    const first = text[0].toUpperCase();
    const last = text[text.length - 1].toUpperCase();
    const hemispheres = HEMISPHERES[axis];
    if (first in hemispheres)
        return { sign: hemispheres[first], body: text.slice(1) };
    if (last in hemispheres)
        return { sign: hemispheres[last], body: text.slice(0, -1) };
    return null;
}
// What is left of a field once its hemisphere letter is gone, as degrees.
function readMagnitude(body, axis) {
    const text = body.trim();
    if (/^\d+\.\d+\.\d+(\.\d+)?$/.test(text)) {
        const [degrees, minutes, ...seconds] = text.split(".");
        return dms(Number(degrees), Number(minutes), Number(seconds.join(".")));
    }
    const symbols = /^(\d+(?:\.\d+)?)[°º](?:(\d+(?:\.\d+)?)')?(?:(\d+(?:\.\d+)?)")?$/.exec(text);
    if (symbols)
        return dms(Number(symbols[1]), Number(symbols[2] ?? 0), Number(symbols[3] ?? 0));
    if (!NUMBER.test(text))
        return null;
    const whole = text.split(".")[0].length;
    const degreeDigits = DEGREE_DIGITS[axis];
    if (whole <= degreeDigits)
        return Number(text);
    if (whole === degreeDigits + 2)
        return packed(text, degreeDigits, false);
    if (whole === degreeDigits + 4)
        return packed(text, degreeDigits, true);
    return null;
}
// ddmm or ddmmss (dddmm, dddmmss for a longitude), the smallest unit possibly decimal.
function packed(text, degreeDigits, withSeconds) {
    const degrees = Number(text.slice(0, degreeDigits));
    const minutes = withSeconds ? Number(text.slice(degreeDigits, degreeDigits + 2)) : Number(text.slice(degreeDigits));
    const seconds = withSeconds ? Number(text.slice(degreeDigits + 2)) : 0;
    return dms(degrees, minutes, seconds);
}
function dms(degrees, minutes, seconds) {
    if (![degrees, minutes, seconds].every(Number.isFinite))
        return null;
    if (minutes >= 60 || seconds >= 60)
        return null;
    return degrees + minutes / 60 + seconds / 3600;
}
// ARINC 424 § 7.2.5: five characters, the letter naming both hemispheres (N north and west,
// E north and east, S south and east, W south and west; H is N at a half degree). Where the
// letter sits says whether the latitude is a half degree and whether the longitude is 100 or more.
const ARINC_HEMISPHERES = { N: [1, -1], H: [1, -1], E: [1, 1], S: [-1, 1], W: [-1, -1] };
function readArinc(token) {
    if (token.length !== 5)
        return null;
    const at = token.search(/[NESWH]/);
    if (at < 0 || !/^\d{4}$/.test(token.slice(0, at) + token.slice(at + 1)))
        return null;
    const letter = token[at];
    if (letter === "H" && at !== 0)
        return null;
    const digits = token.slice(0, at) + token.slice(at + 1);
    const [latSign, lonSign] = ARINC_HEMISPHERES[letter];
    const tens = Number(digits.slice(0, 2));
    const lonDigits = Number(digits.slice(2));
    let lat;
    let lon;
    if (at === 4) {
        lat = tens;
        lon = lonDigits;
    }
    else if (at === 2) {
        lat = tens;
        lon = 100 + lonDigits;
    }
    else if (at === 0) {
        lat = tens + 0.5;
        lon = lonDigits;
    }
    else if (at === 1) {
        lat = tens + 0.5;
        lon = 100 + lonDigits;
    }
    else {
        return null;
    }
    if (lat > 90 || lon > 180)
        return null;
    return { lat: latSign * lat, lon: lonSign * lon };
}
// dd[L]ddd[L] or [L]dd[L]ddd, with minutes and seconds packed after the degrees as the guide
// lists them; the smallest unit may be decimal.
function readPacked(token) {
    const suffix = /^(\d{2,6}(?:\.\d+)?)([NS])(\d{3,7}(?:\.\d+)?)([EW])$/.exec(token);
    const prefix = /^([NS])(\d{2,6}(?:\.\d+)?)([EW])(\d{3,7}(?:\.\d+)?)$/.exec(token);
    const parts = suffix
        ? { lat: suffix[1], latHemisphere: suffix[2], lon: suffix[3], lonHemisphere: suffix[4] }
        : prefix
            ? { lat: prefix[2], latHemisphere: prefix[1], lon: prefix[4], lonHemisphere: prefix[3] }
            : null;
    if (!parts)
        return null;
    const latWhole = parts.lat.split(".")[0].length;
    const lonWhole = parts.lon.split(".")[0].length;
    // Both halves carry the same units: degrees, degrees and minutes, or all three.
    if (latWhole - DEGREE_DIGITS.lat !== lonWhole - DEGREE_DIGITS.lon)
        return null;
    const lat = readMagnitude(parts.lat, "lat");
    const lon = readMagnitude(parts.lon, "lon");
    if (lat === null || lon === null || lat > 90 || lon > 180)
        return null;
    return {
        lat: HEMISPHERES.lat[parts.latHemisphere] * lat,
        lon: HEMISPHERES.lon[parts.lonHemisphere] * lon,
    };
}
//# sourceMappingURL=topsky-position.js.map