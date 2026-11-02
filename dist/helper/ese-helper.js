"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.EseHelper = void 0;
const geo_helper_1 = require("./geo-helper");
const turf = __importStar(require("@turf/turf"));
const projection_1 = require("@turf/projection");
const fs_1 = __importDefault(require("fs"));
const atc_position_parser_1 = require("../commands/converter/nse/atc-position-parser");
const procedure_parser_1 = require("../commands/converter/nse/procedure-parser");
const logger_1 = require("./logger");
const radars_1 = require("./radars");
// CIRCLE_SECTORLINE renders as a regular polygon. 10 sides under-covered a 2.5nm tower zone by
// about 3 percent of its area; 64 is visually round at every radius the sector files use.
const CIRCLE_STEPS = 64;
class EseHelper {
    static isGNG = false;
    static createEmptySector() {
        return {
            name: "",
            order: 0,
            handle: false,
            actives: [],
            owners: [],
            borders: [],
            depApts: [],
            arrApts: [],
            guests: [],
            floor: 0,
            ceiling: 0,
        };
    }
    static createEmptySectorLine() {
        return {
            id: 0,
            points: [],
            displaySectorLines: [],
        };
    }
    static async parseEseContent(eseFilePath, allNavaids, isGNG = false) {
        const lines = fs_1.default.readFileSync(eseFilePath, "utf8").split("\n");
        this.isGNG = isGNG;
        const result = {
            position: [],
            procedure: [],
            sectors: [],
            sectorLines: [],
            copx: [],
            radars: { stations: [], holes: [] },
        };
        const context = {
            currentSector: this.createEmptySector(),
            currentSectorLine: this.createEmptySectorLine(),
            currentSectorLinePublished: false,
            baseMatrixInt: 690,
            numericIDReplacementMatrix: {},
            processingNewSector: false,
            sectorLineCount: 0,
            handleSectorLineIds: {},
            pendingSectorLineDisplayData: [],
            radar: new radars_1.RadarSectionParser(),
        };
        let currentSection = "";
        for (const rawLine of lines) {
            const line = this.cleanLine(rawLine);
            if (!this.isValidLine(line))
                continue;
            if (this.isSectionHeader(line)) {
                if (currentSection === "AIRSPACE" && context.processingNewSector) {
                    this.finalizeSector(context);
                }
                currentSection = this.extractSectionName(line);
                continue;
            }
            this.handleLine(line, currentSection, result, context, allNavaids);
        }
        if (context.processingNewSector) {
            this.finalizeSector(context);
        }
        this.numberHandleSectorLines(context, result);
        this.processPendingSectorLineDisplayData(context, result);
        result.radars = context.radar.finish();
        return result;
    }
    static handleLine(line, section, result, context, allNavaids) {
        switch (section) {
            case "FREETEXT":
                break;
            case "POSITIONS":
                this.handlePosition(line, result);
                break;
            case "AIRSPACE":
                this.handleAirspace(line, result, context, allNavaids);
                break;
            case "RADAR":
                context.radar.handleLine(line);
                break;
            default:
                this.handleDefault(line, result);
                break;
        }
    }
    static finalizeSector(context) {
        if (!context.currentSector.handle && context.currentSector.borders.length === 0) {
            (0, logger_1.logESEParsingWarning)(`Sector "${context.currentSector.name}" has no borders defined`);
        }
        context.processingNewSector = false;
    }
    static cleanLine(line) {
        return line.replace(/[�\r]/g, "").trim();
    }
    static isValidLine(line) {
        return Boolean(line && !line.startsWith(";="));
    }
    static isSectionHeader(line) {
        return line.startsWith("[") && line.endsWith("]");
    }
    static extractSectionName(line) {
        return line.slice(1, -1);
    }
    static handlePosition(line, result) {
        if (line.startsWith(";") || !line.trim())
            return;
        const position = (0, atc_position_parser_1.parseAtcPositionLine)(line, this.isGNG);
        if (position) {
            result.position.push(position);
        }
        else {
            (0, logger_1.logESEParsingWarning)(`Failed to parse ATC position line: "${line}"`);
        }
    }
    static handleDefault(line, result) {
        const data = line.split(":");
        if (data.length >= 3 && this.isProcedure(data[0])) {
            this.handleProcedure(line, result);
        }
    }
    static isProcedure(value) {
        return value.includes("STAR") || value.includes("SID");
    }
    static handleProcedure(line, result) {
        const proc = (0, procedure_parser_1.parseESEProcedure)(line);
        if (proc) {
            result.procedure.push(proc);
        }
    }
    static handleAirspace(line, result, context, allNavaids) {
        const handlers = {
            SECTORLINE: () => this.handleSectorLine(line, result, context, allNavaids),
            CIRCLE_SECTORLINE: () => this.handleSectorLine(line, result, context, allNavaids),
            DISPLAY: () => this.handleDisplay(line, context),
            COORD: () => this.handleCoord(line, context),
            SECTOR: () => this.handleNewSector(line, result, context),
            OWNER: () => this.handleOwner(line, context),
            BORDER: () => this.handleBorder(line, context),
            DEPAPT: () => this.handleDepApt(line, context),
            ARRAPT: () => this.handleArrApt(line, context),
            ACTIVE: () => this.handleActive(line, context),
            GUEST: () => this.handleGuest(line, context),
            DISPLAY_SECTORLINE: () => this.handleDisplaySectorLine(line, context, result),
            COPX: () => this.handleCopx(line, result),
            FIR_COPX: () => this.handleCopx(line, result),
        };
        const prefix = line.split(":")[0];
        const handler = handlers[prefix];
        if (handler) {
            handler();
        }
    }
    static handleSectorLine(line, result, context, allNavaids) {
        const id = line.split(":")[1];
        const numericId = this.isHandleBlock(id) ? this.getHandleSectorLineId(id, context) : this.getNumericId(id, context);
        context.currentSectorLine = {
            id: numericId,
            points: [],
            displaySectorLines: [],
        };
        context.currentSectorLinePublished = true;
        result.sectorLines.push(context.currentSectorLine);
        if (line.startsWith("CIRCLE_SECTORLINE:")) {
            this.handleCircleSectorLine(line, context, allNavaids);
        }
    }
    // An "Only ..." block is a handle for an owner chain; GNG files name real airspace that way.
    static isHandleBlock(name) {
        return name.startsWith("Only") && !this.isGNG;
    }
    // Provisional negative id, so the ids of every other sectorline stay as they were without handles.
    static getHandleSectorLineId(id, context) {
        context.handleSectorLineIds[id] ??= -(Object.keys(context.handleSectorLineIds).length + 1);
        return context.handleSectorLineIds[id];
    }
    // Handle sectorlines take the ids after the last named one, in file order.
    static numberHandleSectorLines(context, result) {
        const finalIds = {};
        for (const provisional of Object.values(context.handleSectorLineIds)) {
            finalIds[provisional] = context.baseMatrixInt++;
        }
        for (const sectorLine of result.sectorLines) {
            if (sectorLine.id < 0)
                sectorLine.id = finalIds[sectorLine.id];
        }
    }
    static getNumericId(id, context) {
        if (/^\d+$/.test(id)) {
            return Number(id);
        }
        if (!context.numericIDReplacementMatrix[id]) {
            context.numericIDReplacementMatrix[id] = context.baseMatrixInt++;
        }
        return context.numericIDReplacementMatrix[id];
    }
    static handleCircleSectorLine(line, context, allNavaids) {
        const parts = line.split(":");
        const geo = this.getCircleCenter(parts, allNavaids);
        if (!geo || !this.isValidGeoCoord(geo)) {
            (0, logger_1.logESEParsingError)(`Invalid or missing coordinates for circle sectorline: "${line}"`);
            return;
        }
        try {
            const radius = Number(parts[parts.length === 5 ? 4 : 3]);
            if (isNaN(radius)) {
                (0, logger_1.logESEParsingError)(`Invalid radius for circle sectorline: "${line}" - radius: "${parts[parts.length === 5 ? 4 : 3]}"`);
                return;
            }
            const circle = turf.circle(turf.point([geo.lon, geo.lat]), radius, {
                steps: CIRCLE_STEPS,
                units: "nauticalmiles",
            });
            // turf emits GeoJSON [lon, lat] and toMercator takes [lon, lat]; passing it reversed is what
            // every other call site in this repo already gets right (geo-helper, asr, init-package).
            const circlePoints = circle.geometry.coordinates[0].map((coord) => (0, projection_1.toMercator)(coord));
            context.currentSectorLine.points = circlePoints;
        }
        catch (error) {
            (0, logger_1.logESEParsingError)(`Failed to create circle for sectorline: "${line}" - center: lat=${geo.lat}, lon=${geo.lon} - error: ${error}`);
        }
    }
    static getCircleCenter(parts, navaids) {
        if (parts.length === 5) {
            const coords = geo_helper_1.geoHelper.convertESEGeoCoordinates(parts[2], parts[3]);
            if (!coords) {
                (0, logger_1.logESEParsingError)(`Failed to convert coordinates from parts: lat="${parts[2]}", lon="${parts[3]}"`);
                return null;
            }
            return { lat: Number(coords.lat), lon: Number(coords.lon) };
        }
        const navaidName = parts[2].trim();
        const navaid = navaids.find((n) => n.name === navaidName);
        if (navaid?.lat === undefined || navaid?.lon === undefined) {
            (0, logger_1.logESEParsingError)(`Navaid "${navaidName}" not found or missing coordinates`);
            return null;
        }
        // NseNavaid carries lat/lon in DEGREES alongside x/y in projected meters. Unprojecting the
        // degrees collapsed every circle centre onto (0, 0); see getCircleCenter's test.
        return { lat: Number(navaid.lat), lon: Number(navaid.lon) };
    }
    // A zero latitude or longitude is a real coordinate, so this checks range rather than truthiness.
    static isValidGeoCoord(geo) {
        if (geo === null || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lon)) {
            return false;
        }
        return Math.abs(geo.lat) <= 90 && Math.abs(geo.lon) <= 180;
    }
    static handleCoord(line, context) {
        const [, lat, lon] = line.split(":");
        const geo = geo_helper_1.geoHelper.convertESEGeoCoordinatesToCartesian(lat, lon);
        if (geo) {
            context.currentSectorLine.points.push(geo);
        }
        else {
            (0, logger_1.logESEParsingError)(`Failed to convert coordinates to cartesian: lat="${lat}", lon="${lon}"`);
        }
    }
    // DISPLAY:<owned>:<compareA>:<compareB> is scoped to the SECTORLINE block it sits in.
    static handleDisplay(line, context) {
        const [ownedVolume, compareA, compareB] = this.splitAndClean(line, "DISPLAY");
        if (!context.currentSectorLinePublished) {
            (0, logger_1.logESEParsingWarning)(`DISPLAY line outside a published sectorline block, dropped: "${line}"`);
            return;
        }
        if (!ownedVolume || !compareA || !compareB) {
            (0, logger_1.logESEParsingError)(`Invalid DISPLAY line, expected owned and two compared volumes: "${line}"`);
            return;
        }
        context.currentSectorLine.displaySectorLines.push({
            ownedVolume,
            compareVolumes: [compareA, compareB],
        });
    }
    static processPendingSectorLineDisplayData(context, result) {
        for (const pending of context.pendingSectorLineDisplayData) {
            const sectorLine = result.sectorLines.find((sl) => sl.id === pending.borderId);
            if (sectorLine) {
                sectorLine.displaySectorLines.push({
                    ownedVolume: pending.ownedVolume,
                    compareVolumes: pending.compareVolumes,
                });
            }
        }
        // Clear the pending data after processing
        context.pendingSectorLineDisplayData = [];
    }
    static handleNewSector(line, result, context) {
        const [, name, floor, ceiling] = line.split(":");
        const order = context.sectorLineCount++;
        if (context.processingNewSector) {
            this.finalizeSector(context);
        }
        const floorNum = Number(floor);
        const ceilingNum = Number(ceiling);
        if (isNaN(floorNum) || isNaN(ceilingNum)) {
            (0, logger_1.logESEParsingWarning)(`Invalid altitude values for sector "${name}": floor="${floor}", ceiling="${ceiling}"`);
        }
        context.currentSector = {
            ...this.createEmptySector(),
            name,
            order,
            handle: this.isHandleBlock(name),
            floor: floorNum,
            ceiling: ceilingNum,
        };
        result.sectors.push(context.currentSector);
        context.processingNewSector = true;
    }
    static splitAndClean(line, prefix) {
        return line
            .replace(`${prefix}:`, "")
            .split(":")
            .map((item) => item.replace(/[\r�]/g, ""));
    }
    static handleOwner(line, context) {
        context.currentSector.owners = this.splitAndClean(line, "OWNER");
    }
    static handleBorder(line, context) {
        const parts = this.splitAndClean(line, "BORDER");
        const invalidBorders = [];
        context.currentSector.borders = parts
            .map((item) => {
            if (!item)
                return null;
            if (/^\d+$/.test(item)) {
                return Number(item);
            }
            const replacementId = context.numericIDReplacementMatrix[item];
            if (!replacementId) {
                invalidBorders.push(item);
                return null;
            }
            return replacementId;
        })
            .filter((item) => item !== null);
        if (invalidBorders.length > 0) {
            (0, logger_1.logESEParsingWarning)(`Sector "${context.currentSector.name}" references undefined border IDs: ${invalidBorders.join(", ")}`);
        }
    }
    static handleDepApt(line, context) {
        const data = this.splitAndClean(line, "DEPAPT");
        context.currentSector.depApts = data;
        // for (const icao of data) {
        //   if (!icao) continue;
        //   if (icao.length !== 4) {
        //     logESEParsingWarning(`Invalid ICAO code in DEPAPT line: "${line}"`);
        //     continue;
        //   }
        //   context.currentSector.actives.push({ type: "depApt", icao });
        // }
    }
    static handleArrApt(line, context) {
        const data = this.splitAndClean(line, "ARRAPT");
        context.currentSector.arrApts = data;
        // for (const icao of data) {
        //   if (!icao) continue;
        //   if (icao.length !== 4) {
        //     logESEParsingWarning(`Invalid ICAO code in ARRAPT line: "${line}"`);
        //     continue;
        //   }
        //   context.currentSector.actives.push({ type: "arrApt", icao });
        // }
    }
    static handleActive(line, context) {
        const [icao, runway] = this.splitAndClean(line, "ACTIVE");
        if (!icao || !runway) {
            (0, logger_1.logESEParsingWarning)(`Invalid ACTIVE line format: "${line}" - expected ICAO and runway`);
            return;
        }
        context.currentSector.actives.push({ type: "runway", icao, runway });
    }
    // GUEST:<position>:<depApt|*>:<arrApt|*>; a wildcard becomes null.
    static handleGuest(line, context) {
        const [position, departure, arrival] = this.splitAndClean(line, "GUEST");
        if (!position || !departure || !arrival) {
            (0, logger_1.logESEParsingWarning)(`Invalid GUEST line format: "${line}" - expected position, departure and arrival`);
            return;
        }
        context.currentSector.guests.push({
            position,
            departureAirport: departure === "*" ? null : departure,
            arrivalAirport: arrival === "*" ? null : arrival,
        });
    }
    static handleCopx(line, result) {
        const copx = this.parseCopx(line);
        if (copx) {
            result.copx.push(copx);
        }
    }
    // TYPE:DEP|FIXBEFORE:DEP_RWY:FIX:ARR|FIXAFTER:ARR_RWY:FROM:TO:CLIMB:DESCEND:NAME
    static parseCopx(line) {
        const parts = line.split(":");
        if (parts.length < 11) {
            (0, logger_1.logESEParsingWarning)(`Invalid COPX line: "${line}"`);
            return null;
        }
        const fix = this.cleanToken(parts[3]);
        if (!fix) {
            (0, logger_1.logESEParsingWarning)(`COPX line missing fix: "${line}"`);
            return null;
        }
        return {
            type: parts[0] === "FIR_COPX" ? "firCopx" : "copx",
            fix,
            depBefore: this.copxWildcard(parts[1]),
            depRwy: this.copxWildcard(parts[2]),
            arrAfter: this.copxWildcard(parts[4]),
            arrRwy: this.copxWildcard(parts[5]),
            fromVolume: this.copxWildcard(parts[6]),
            toVolume: this.copxWildcard(parts[7]),
            climbFt: this.copxLevel(parts[8]),
            descendFt: this.copxLevel(parts[9]),
            name: this.cleanToken(parts.slice(10).join(":")).replace(/^[\^|]+/, ""),
        };
    }
    static cleanToken(raw) {
        return (raw ?? "").replace(/[\r�]/g, "").trim();
    }
    static copxWildcard(raw) {
        const v = this.cleanToken(raw);
        return v === "" || v === "*" ? null : v;
    }
    static copxLevel(raw) {
        const v = this.copxWildcard(raw);
        if (v === null)
            return null;
        const n = Number(v);
        return isNaN(n) ? null : n;
    }
    static handleDisplaySectorLine(line, context, result) {
        const [borderId, ownedVolume, ...others] = this.splitAndClean(line, "DISPLAY_SECTORLINE");
        const borderIdNum = Number(borderId);
        if (isNaN(borderIdNum)) {
            (0, logger_1.logESEParsingError)(`Invalid border ID in DISPLAY_SECTORLINE: "${borderId}" in line: "${line}"`);
            return;
        }
        const displayData = {
            ownedVolume,
            compareVolumes: others,
        };
        const borderExists = result.sectorLines.find((sl) => sl.id === borderIdNum);
        if (!borderExists) {
            context.pendingSectorLineDisplayData.push({ borderId: borderIdNum, ...displayData });
        }
        else {
            borderExists.displaySectorLines.push(displayData);
            console.log(`Added DISPLAY_SECTORLINE to existing border ID: ${borderIdNum}`);
        }
    }
}
exports.EseHelper = EseHelper;
//# sourceMappingURL=ese-helper.js.map