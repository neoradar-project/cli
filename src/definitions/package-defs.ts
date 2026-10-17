export interface LatLon {
  lat: number;
  lon: number;
}

interface SectorLineDisplay {
  ownedVolume: string;
  compareVolumes: string[];
}

export interface SectorGuest {
  position: string;
  departureAirport: string | null;
  arrivalAirport: string | null;
}

export interface Sector {
  name: string;
  order: number; // place among every SECTOR line of the ESE, 0-based, Only blocks included
  handle: boolean; // an "Only ..." block: a name for an owner chain and DISPLAY rules, not airspace
  actives: Array<any>;
  owners: string[];
  borders: number[];
  depApts: string[];
  arrApts: string[];
  guests: SectorGuest[];
  floor: number;
  ceiling: number;
}

export type CartesianPoint = number[];

export interface SectorLine {
  id: number;
  points: CartesianPoint[];
  displaySectorLines: SectorLineDisplay[];
}

export interface NseNavaid {
  name: string;
  freq: number;
  type: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  uuid: string;
}

export interface PackageAtcPosition {
  callsign: string;
  name: string;
  frequency: string;
  identifier: string;
  sector: string;
  subSector: string;
  facility: string;
  squawkStart: string;
  squawkEnd: string;
  visibilityPoints: [number, number][];
}

export interface PackageProcedure {
  type: string;
  icao: string;
  name: string;
  runway: string;
  points: string[];
}

export interface PackageMapLayer {
  name: string;
  type: "geojson";
  source?: string;
  defaultStyle?: any;
  hasLabels?: boolean;
  isLabelLayer?: boolean;
}

export interface PackageManifest {
  name: string;
  id: string;
  createdAt: string;
  version: string;
  namespace: string;
  description: string;
  fonts: { alias: string; src: string }[];
  lastActiveProfile: string;
  devDisableAntialiasing: boolean;
  centerPoint: number[];
  mapLayers: PackageMapLayer[];
}
