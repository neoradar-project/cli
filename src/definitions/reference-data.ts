// The vAcc's reference data in its sector source's data/ folder: @schemas data/holds.schema.json and
// data/altimetry.schema.json are the format, and these types follow them.

export interface ReferenceSource {
  name: string;
  url?: string;
  version?: string;
  licence?: string;
  notes?: string;
}

export interface HoldLevel {
  value: number;
  uom: "FT" | "FL";
}

export interface HoldMinimumLevel {
  rule: "transitionLevel";
  airport: string;
  plusLevels: number;
  floor?: HoldLevel;
  whenRunway?: { designator: string; use?: "any" | "arrival" | "departure" };
}

export interface HoldProperties {
  fix: string;
  name: string;
  usage?: "en-route" | "terminal" | "approach";
  servesAirports?: string[];
  inboundCourse: { value: number; reference: "magnetic" | "true" };
  turnDirection: "left" | "right";
  outboundLeg?: { timeMin: number } | { distanceNm: number };
  lowerLimit: HoldLevel;
  upperLimit: HoldLevel;
  speedLimitKt?: number;
  minimumLevels?: HoldMinimumLevel[];
  blockedLevels?: HoldLevel[];
  separatedHolds?: { hold: string; insertDistanceNm: number }[];
  published?: boolean;
  aircraft?: "all" | "propeller" | "jet";
  notes?: string;
}

export interface HoldFeature {
  type: "Feature";
  id: string;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: HoldProperties;
}

export interface HoldsDocument {
  $schema?: string;
  type: "FeatureCollection";
  sources: ReferenceSource[];
  features: HoldFeature[];
}

export interface TransitionLevelBand {
  belowHpa?: number;
  aboveTransitionAltitudeFt?: number;
  flightLevel?: number;
}

export interface TransitionLevelTable {
  id: string;
  description?: string;
  bands: TransitionLevelBand[];
}

export interface TransitionLevelRule {
  table: string;
  lowestQnhOf?: string[];
}

export interface AltimetryAirfield {
  icao: string;
  transitionAltitudeFt?: number;
  qnh1013IsHigh?: boolean;
  transitionLevel?: TransitionLevelRule;
}

export interface AltimetryTma {
  name: string;
  description?: string;
  transitionAltitudeFt: number;
  qnh1013IsHigh?: boolean;
  transitionLevel: TransitionLevelRule & { lowestQnhOf: string[] };
}

export interface AltimetryRegion {
  name: string;
  airfields: string[];
  adjustmentHpa: number;
}

// [longitude, latitude], WGS84 degrees.
export type ReferencePosition = [number, number];

export interface TransitionAltitudeArea {
  name?: string;
  transitionAltitudeFt: number;
  circle?: { center: ReferencePosition; radiusNm: number };
  polygon?: ReferencePosition[];
}

export interface AltimetryDocument {
  $schema?: string;
  sources: ReferenceSource[];
  transitionLevels?: TransitionLevelTable[];
  airfields?: AltimetryAirfield[];
  tmas?: AltimetryTma[];
  regions?: AltimetryRegion[];
  areas?: TransitionAltitudeArea[];
}
