export interface LoginProfiles {
  callsign: string;
  range: number;
  atisLine1: string;
  atisLine2: string;
  atisLine3: string;
  atisLine4: string;
}

export interface Position {
  callsign: string;
  facility: number;
  sectors: string[]; // First element is primary sector, others are sectors to activate when owned
  anchor: string;
}

export interface IcaoAircraft {
  icao: string;
  engines: string;
  builder: string;
  wakeCat: string;
  recatCat: string;
  name: string;
}

export interface IcaoAirline {
  icao: string;
  name: string;
  callsign: string;
  country: string;
}

export interface BorderLine {
  id: number;
  lines: Array<Array<number>>;
  displaySectorLines: SectorLineDisplay[];
}

export interface VolumeGuest {
  position: string;
  departureAirport: string | null;
  arrivalAirport: string | null;
}

export interface Volume {
  id: string;
  // The volume's SECTOR line among all SECTOR lines of the ESE, 0-based and unique across the file.
  order: number;
  // The block's own OWNER list in file order, head included; the sector's `owners` merges every block's tail.
  owners: string[];
  definition: number[];
  floor: number;
  ceiling: number;
  activationCondition: any[];
  // ESE per-flight filters: the volume applies to every flight when both airport lists are empty.
  departureAirports: string[];
  arrivalAirports: string[];
  guests: VolumeGuest[];
}

export interface SectorLineDisplay {
  ownedVolume: string;
  compareVolumes: string[];
}

export interface Sector {
  id: number; // Internal
  volumes: Volume[];
  owners: string[]; // Array of position identifiers in priority order (first = highest)
  identifier: string; // "LLN" "LS"
  frequency: number;
  activeAirports: string[];
  departureAirports: string[];
  arrivalAirports: string[];
  facility: number;
  anchor: string; // "EGLL" "LFFF"
}

// EuroScope COPX / FIR_COPX. null = wildcard ("*"); array order is priority (first full match wins).
export interface Copx {
  type: "copx" | "firCopx";
  fix: string;
  depBefore: string | null; // dep airport OR fix-before-COP
  depRwy: string | null;
  arrAfter: string | null; // arr airport OR fix-after-COP
  arrRwy: string | null;
  fromVolume: string | null;
  toVolume: string | null;
  climbFt: number | null;
  descendFt: number | null;
  name: string;
}

// Updated interface to ONLY support arrays of LoginProfiles as values
export interface NestedLoginProfiles {
  [key: string]: LoginProfiles[];
}

// Updated ATCData interface to include the nested login profiles
export interface ATCData {
  loginProfiles: NestedLoginProfiles;
  positions: Record<string, Position>;
  icaoAircraft: Record<string, IcaoAircraft>;
  icaoAirlines: Record<string, IcaoAirline>;
  alias: Record<string, string>;
  borderLines: Record<number, BorderLine>;
  sectors: Record<string, Sector>;
  copx: Copx[];
}

// Enum for facility types (used for mapping from callsign suffix)
export enum AtcPositionType {
  OBS = 0,
  FSS = 1,
  DEL = 2,
  GND = 3,
  TWR = 4,
  APP = 5,
  CTR = 6,
  ATIS = 7,
}

export interface RecatDefinition {
  icao: string;
  categoryLabel: string;
}
