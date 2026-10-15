"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.COORD_GENERATORS = void 0;
exports.generatedVertices = generatedVertices;
const topsky_coord_geometry_1 = require("./topsky-coord-geometry");
const topsky_lexer_1 = require("./topsky-lexer");
/**
 * The eleven COORD_* lines of a maps file, each read into the vertices it adds to the pending
 * COORDLINE or COORDPOLY. A line that cannot be read adds none and is warned about with why.
 */
exports.COORD_GENERATORS = new Set([
    "COORD_PBD",
    "COORD_FC",
    "COORD_PBX",
    "COORD_CR",
    "COORD_FD",
    "COORD_AF",
    "COORD_CIRCLE",
    "COORD_TURN",
    "COORD_DF",
    "COORD_HM",
    "COORD_LIST",
]);
// Every field after the keyword, by the guide's two forms of each line: [lat:lon form, position form].
const FIELD_COUNTS = {
    COORD_PBD: [4, 3],
    COORD_PBX: [6, 4],
    COORD_AF: [7, 6],
    COORD_CR: [4, 3],
    COORD_DF: [6, 5],
    COORD_FD: [4, 3],
    COORD_HM: [7, 6],
    COORD_CIRCLE: [4, 3],
};
class Unread extends Error {
}
/** The vertices one COORD_* line adds after `previous`, the last vertex defined; null after a warning. */
function generatedVertices(line, previous, positionAt) {
    try {
        return read(line, previous, positionAt);
    }
    catch (error) {
        if (error instanceof Unread) {
            (0, topsky_lexer_1.warn)(line, `${line.keyword} ${error.message}, so it adds no vertex`);
            return null;
        }
        throw error;
    }
}
function read(line, previous, positionAt) {
    const values = line.fields.slice(1);
    const counts = FIELD_COUNTS[line.keyword];
    // Fields a position takes in this line's form, and how far later fields sit after a one-field one.
    const width = counts && values.length === counts[0] ? 2 : 1;
    if (counts && !counts.includes(values.length)) {
        throw new Unread(`needs ${counts[0]} fields with a latitude and a longitude, or ${counts[1]} with a position`);
    }
    const shift = width - 1;
    const at = (index) => {
        const point = positionAt(line, index, width);
        if (!point)
            throw new Unread(`field "${line.fields.slice(index, index + width).join(":")}" is neither coordinates nor a name the sector file holds`);
        return point;
    };
    const last = () => {
        if (!previous)
            throw new Unread("needs a vertex before it in the map to start from");
        return previous;
    };
    switch (line.keyword) {
        case "COORD_PBD":
            return [(0, topsky_coord_geometry_1.destination)(at(1), bearing(line, 2 + shift), distance(line, 3 + shift))];
        case "COORD_FC":
            if (values.length !== 2)
                throw new Unread("needs a bearing and a distance");
            return [(0, topsky_coord_geometry_1.destination)(last(), bearing(line, 1), distance(line, 2))];
        case "COORD_PBX": {
            const met = (0, topsky_coord_geometry_1.intersection)(at(1), bearing(line, 2 + shift), at(3 + shift), bearing(line, 4 + 2 * shift));
            if (!met)
                throw new Unread("names two bearings that do not meet ahead of both points");
            return [met];
        }
        case "COORD_CR": {
            const met = (0, topsky_coord_geometry_1.intersection)(last(), bearing(line, 1), at(2), bearing(line, 3 + shift));
            if (!met)
                throw new Unread("names a course that does not meet the radial ahead");
            return [met];
        }
        case "COORD_FD": {
            const met = (0, topsky_coord_geometry_1.crossing)(last(), bearing(line, 1), at(2), distance(line, 3 + shift));
            if (!met)
                throw new Unread("names a bearing that does not cross the circle ahead");
            return [met];
        }
        case "COORD_AF": {
            const centre = at(1);
            const direction = (line.fields[5 + shift] ?? "").trim();
            if (direction !== ">" && direction !== "<")
                throw new Unread(`direction "${direction}" is neither > nor <`);
            return (0, topsky_coord_geometry_1.arc)(centre, distance(line, 2 + shift), spacing(line, 3 + shift), bearing(line, 4 + shift), direction === ">", bearing(line, 6 + shift));
        }
        case "COORD_CIRCLE":
            return (0, topsky_coord_geometry_1.circle)(at(1), distance(line, 2 + shift), spacing(line, 3 + shift));
        case "COORD_TURN": {
            if (values.length !== 4)
                throw new Unread("needs a radius, a spacing, an initial track and a track change");
            const change = number(line, 4, "track change");
            if (Math.abs(change) > 360)
                throw new Unread(`track change ${change} is not from -360 to 360`);
            return (0, topsky_coord_geometry_1.turn)(last(), radius(line, 1).nm, spacing(line, 2), bearing(line, 3), change);
        }
        case "COORD_DF": {
            const direction = (line.fields[2] ?? "").trim().toUpperCase();
            if (direction !== "L" && direction !== "R" && direction !== "E")
                throw new Unread(`turn direction "${direction}" is not L, R or E`);
            const vertices = (0, topsky_coord_geometry_1.turnDirect)(last(), bearing(line, 1), direction, radius(line, 3).nm, spacing(line, 4), at(5));
            if (!vertices)
                throw new Unread("names a point inside the turn, which a turn direct never reaches");
            return vertices;
        }
        case "COORD_HM": {
            const fix = at(1);
            const direction = (line.fields[3 + shift] ?? "").trim().toUpperCase();
            if (direction !== "L" && direction !== "R")
                throw new Unread(`turn direction "${direction}" is not L or R`);
            const turnRadius = radius(line, 5 + shift);
            const lengthNm = length(line, 4 + shift, turnRadius);
            return (0, topsky_coord_geometry_1.holding)(fix, bearing(line, 2 + shift), direction, lengthNm, turnRadius.nm, spacing(line, 6 + shift));
        }
        case "COORD_LIST":
            return list(line, positionAt);
    }
    throw new Unread("is not a computed coordinate line");
}
// COORD_LIST:ListSep:LatLonSep:List: each entry a <latitude> and <longitude> joined by LatLonSep, else a <position>.
function list(line, positionAt) {
    const listSeparator = line.fields[1] ?? "";
    const pairSeparator = line.fields[2] ?? "";
    if (listSeparator.length !== 1 || pairSeparator.length !== 1) {
        throw new Unread("needs one character each to separate the entries and a latitude from its longitude, neither the field separator");
    }
    const entries = line.fields.slice(3).join(":").split(listSeparator).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
    if (entries.length === 0)
        throw new Unread("lists no coordinates");
    return entries.map((entry) => {
        const pair = entry.split(pairSeparator);
        const fields = pair.length === 2 ? pair : [entry];
        const point = positionAt({ ...line, fields }, 0, pair.length === 2 ? 2 : 1);
        if (!point)
            throw new Unread(`entry "${entry}" is neither coordinates nor a name the sector file holds`);
        return point;
    });
}
function number(line, index, what) {
    const text = (line.fields[index] ?? "").trim();
    const value = text === "" ? NaN : Number(text);
    if (!Number.isFinite(value))
        throw new Unread(`${what} "${text}" is not a number`);
    return value;
}
// A true bearing or course, 0 to 360. An M suffix is magnetic, which needs a declination a build does not have.
function bearing(line, index) {
    const text = (line.fields[index] ?? "").trim();
    if (/^\d+(\.\d+)?M$/i.test(text)) {
        throw new Unread(`bearing "${text}" is magnetic, and TopSky converts it with the declination its System_MagModel settings choose (an IGRF or WMM table by default, the sector file's [INFO] value only at System_MagModel_Type 0), which the converter does not have`);
    }
    const value = number(line, index, "bearing");
    if (value < 0 || value > 360)
        throw new Unread(`bearing ${value} is not from 0 to 360`);
    return value;
}
function distance(line, index) {
    const value = number(line, index, "distance");
    if (value <= 0)
        throw new Unread(`distance ${value} is not a positive number of nautical miles`);
    return value;
}
function spacing(line, index) {
    const value = number(line, index, "spacing");
    if (value < 0.1 || value > 120)
        throw new Unread(`spacing ${value} is not from 0.1 to 120 degrees`);
    return value;
}
// A radius in nautical miles, or a groundspeed with a KTS suffix whose rate one turn it is.
function radius(line, index) {
    const text = (line.fields[index] ?? "").trim();
    const speed = /^(\d+(\.\d+)?)KTS$/i.exec(text);
    if (speed) {
        const kts = Number(speed[1]);
        if (kts <= 0)
            throw new Unread(`groundspeed ${text} is not positive`);
        return { nm: (0, topsky_coord_geometry_1.turnRadiusNm)(kts), kts };
    }
    const nm = number(line, index, "radius");
    if (nm <= 0)
        throw new Unread(`radius ${nm} is not a positive number of nautical miles`);
    return { nm, kts: null };
}
// A leg length in nautical miles, or minutes with a MIN suffix at the groundspeed the radius gives.
function length(line, index, turnRadius) {
    const text = (line.fields[index] ?? "").trim();
    const minutes = /^(\d+(\.\d+)?)MIN$/i.exec(text);
    if (minutes)
        return (Number(minutes[1]) / 60) * (turnRadius.kts ?? (0, topsky_coord_geometry_1.groundspeedKts)(turnRadius.nm));
    const nm = number(line, index, "length");
    if (nm <= 0)
        throw new Unread(`length ${nm} is not a positive number of nautical miles`);
    return nm;
}
//# sourceMappingURL=topsky-map-coords.js.map