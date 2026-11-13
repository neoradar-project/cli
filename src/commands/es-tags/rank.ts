import { ACTION_TAGS, CATALOG, LABEL_CLICK_ACTIONS, TagItemRender } from "./tables";

// What an item shows or a function does, as a small set of words, read from its name and description.
// Ranking compares these sets, so "CFL (Cleared Flight Level)" finds clearedFlightLevel and computedCFL and
// not a key that merely shares letters with it.
const RULES: [RegExp, string[]][] = [
  [/\b(cfl|cleared (flight )?(level|altitude)|temporary|temp)\b/, ["level", "cleared"]],
  [/\b(pel|planned entry|entry level)\b/, ["level", "entry"]],
  [/\b(xfl|exit level)\b/, ["level", "exit"]],
  [/\b(rfl|final altitude|planned level|planned flight level|cruise)\b/, ["level", "planned"]],
  [/\b(afl|altitude|level|fl)\b/, ["level"]],
  [/\b(copn|entry)\b/, ["entry"]],
  [/\b(copx|exit)\b/, ["exit"]],
  [/\b(point|fix|waypoint)\b/, ["point"]],
  [/\bcoord/, ["coordination"]],
  [/\b(speed|gs|asp|tas|ias|mach)\b/, ["speed"]],
  [/\b(heading|hdg|ahdg)\b/, ["heading"]],
  [/\b(rate|vertical|arc)\b/, ["rate"]],
  [/\bcallsign\b/, ["callsign"]],
  [/\b(squawk|ssr|tssr|assr)\b/, ["squawk"]],
  [/\btransponder\b/, ["transponder"]],
  [/\b(assigned|asp|ahdg|arc|assr)\b/, ["assigned"]],
  [/\b(sector|si)\b/, ["sector"]],
  [/\b(sector indicator|si)\b/, ["indicator"]],
  [/\b(controller|tracking|owner|owned|handoff)\b/, ["controller"]],
  [/\b(time|eta|eet|etd|atd|eobt|aobt|estimate|hhmm)\b/, ["time"]],
  [/\b(aircraft type|atyp|ac type|ac short type|raw type)\b/, ["type"]],
  [/\b(wake|wtc|wtg|recat|category)\b/, ["wake"]],
  [/\b(airport|aerodrome|ades|adep|destination|origin)\b/, ["airport"]],
  [/\b(route|direct|dct|waypoint)\b/, ["route"]],
  [/\bdirect\b/, ["direct"]],
  [/\b(alert|alrt|warning|stca|msaw|clam|ram|aiw|apw|mtcd|conflict|dupe|duplicate|emergency|hijack|radio failure)\b/, ["alert"]],
  [/\b(scratch|scratchpad|text|op text)\b/, ["text"]],
  [/\b(communication|voice|com|frequency|freq)\b/, ["comms"]],
  [/\b(flight rule|flight rules|rules)\b/, ["flightRule"]],
  [/\b(ground status|sts)\b/, ["groundStatus"]],
  [/\b(runway|rwy)\b/, ["runway"]],
  [/\b(sid|star|procedure)\b/, ["procedure"]],
  [/\brelease/, ["release"]],
  [/\bstand\b/, ["stand"]],
  [/\b(cpdlc|datalink|dcl|pdc|hoppie)\b/, ["datalink"]],
  [/\bintention\b/, ["exit", "point"]],
  [/\b(menu|popup|list|dialog)\b/, ["menu"]],
  [/\bedit\b/, ["edit"]],
  [/\b(assume|track an aircraft)\b/, ["track", "controller"]],
  [/\b(acknowledge|ack)\b/, ["alert"]],
  [/\b(sep|separation|vsep)\b/, ["separation"]],
  [/\bhold\b/, ["hold"]],
  [/\blost\b/, ["lost"]],
];

// Shared alone, these say little about what is shown.
const GENERIC = new Set(["menu", "edit", "level", "point"]);

export function semanticTags(text: string): string[] {
  const words = text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_/]/g, " ")
    .toLowerCase();
  const tags = new Set<string>();
  for (const [pattern, add] of RULES) if (pattern.test(words)) add.forEach((tag) => tags.add(tag));
  return [...tags].sort();
}

// Shared tags weighted (a generic one a quarter), over the geometric mean of the two set sizes.
export function similarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const shared = a.filter((tag) => b.includes(tag));
  if (shared.every((tag) => GENERIC.has(tag))) return 0;
  const weight = shared.reduce((sum, tag) => sum + (GENERIC.has(tag) ? 0.25 : 1), 0);
  return weight / Math.sqrt(a.length * b.length);
}

export interface RankedItem {
  label: string;
  render: TagItemRender[];
  differs: string;
}

export interface RankedAction {
  label: string;
  action: string;
  differs: string;
}

export interface NearItem {
  render: TagItemRender[];
  differs: string;
}

export interface NearAction {
  action: string;
  differs: string;
}

export const renderLabel = (render: TagItemRender[]): string =>
  render
    .map((item) => {
      const { itemName, ...rest } = item;
      const options = Object.entries(rest).map(([key, value]) => `${key} ${JSON.stringify(value)}`);
      const name = itemName === "text" ? `text ${JSON.stringify(item.value)}` : itemName;
      const shown = options.filter((option) => !(itemName === "text" && option.startsWith("value ")));
      return shown.length > 0 ? `${name} (${shown.join(", ")})` : name;
    })
    .join(" + ");

// The table's near matches first, in its order, then catalog keys by what they show, best first.
export function rankItemCandidates(tags: string[], near: NearItem[], limit = 5): RankedItem[] {
  const ranked: RankedItem[] = near.map((candidate) => ({ label: renderLabel(candidate.render), render: candidate.render, differs: candidate.differs }));
  const taken = new Set(near.flatMap((candidate) => candidate.render.map((item) => item.itemName)));
  const scored = CATALOG.map((entry, order) => ({ entry, order, score: similarity(tags, semanticTags(`${entry.key} ${entry.title}`)) }))
    .filter((row) => row.score > 0 && !taken.has(row.entry.key))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  for (const row of scored) {
    if (ranked.length >= limit) break;
    ranked.push({ label: row.entry.key, render: [{ itemName: row.entry.key }], differs: `not checked against it; the client's ${row.entry.title}: ${row.entry.description}` });
  }
  return ranked.slice(0, Math.max(limit, near.length));
}

export function rankActionCandidates(tags: string[], near: NearAction[], limit = 5): RankedAction[] {
  const ranked: RankedAction[] = near.map((candidate) => ({ label: candidate.action, action: candidate.action, differs: candidate.differs }));
  const taken = new Set(near.map((candidate) => candidate.action));
  const scored = LABEL_CLICK_ACTIONS.map((action, order) => ({ action, order, score: similarity(tags, ACTION_TAGS[action] ?? []) }))
    .filter((row) => row.score > 0 && !taken.has(row.action))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  for (const row of scored) {
    if (ranked.length >= limit) break;
    ranked.push({ label: row.action, action: row.action, differs: `not checked against it; the client's ${row.action} click (${(ACTION_TAGS[row.action] ?? []).join(", ")})` });
  }
  return ranked.slice(0, Math.max(limit, near.length));
}
