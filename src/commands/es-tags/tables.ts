import builtinTable from "../../definitions/es-tags/euroscope-builtin.json";
import topskyTable from "../../definitions/es-tags/topsky.json";
import ukcpTable from "../../definitions/es-tags/uk-controller-plugin.json";
import ccdsrTable from "../../definitions/es-tags/ccds-r.json";
import catalogTable from "../../definitions/es-tags/neoradar-catalog.json";
import mappingTable from "../../definitions/es-tags/mapping.json";
import labelsSchema from "../../definitions/labels.schema.json";

// The provider a TAGITEM line names for an id EuroScope itself registered (its plugin field is empty).
export const EUROSCOPE = "EuroScope";

export type TagItemRender = Record<string, unknown> & { itemName: string };

export interface IdEntry {
  id: number;
  name: string;
  shows?: string;
  does?: string;
}

export interface PluginTable {
  plugin: string;
  source: Record<string, string>;
  items: IdEntry[];
  functions: IdEntry[];
}

export type ItemMapping =
  | { kind: "lineBreak" }
  | { kind: "lineBreakIfNotEmpty" }
  | { kind: "staticText" }
  | { kind: "exact"; render: TagItemRender[]; note?: string }
  | { kind: "near"; shows?: string; candidates: { render: TagItemRender[]; differs: string }[] }
  | { kind: "none"; shows?: string }
  | { kind: "sameAs"; of: string };

export type FunctionMapping =
  | { kind: "exact"; action: string }
  | { kind: "near"; does?: string; candidates: { action: string; differs: string }[] }
  | { kind: "none"; does?: string }
  | { kind: "sameAs"; of: string };

export interface CatalogEntry {
  key: string;
  title: string;
  description: string;
  group: string;
  valueType: string;
}

interface MappingFile {
  items: Record<string, ItemMapping>;
  functions: Record<string, FunctionMapping>;
  actions: Record<string, string[]>;
  listOnlyActions: string[];
}

const mapping = mappingTable as unknown as MappingFile;

export const PLUGIN_TABLES: PluginTable[] = [builtinTable, topskyTable, ukcpTable, ccdsrTable].map((table) => ({
  ...(table as unknown as PluginTable),
  plugin: (table as { plugin: string }).plugin === "" ? EUROSCOPE : (table as { plugin: string }).plugin,
}));

export const CATALOG: CatalogEntry[] = (catalogTable as { items: CatalogEntry[] }).items;
const catalogKeys = new Set(CATALOG.map((entry) => entry.key));

export const LABELS_SCHEMA: object = labelsSchema;

export const providerOf = (pluginField: string): string => (pluginField === "" ? EUROSCOPE : pluginField);
export const tableKey = (provider: string, id: number): string => `${provider}|${id}`;

export function findTable(provider: string): PluginTable | undefined {
  return PLUGIN_TABLES.find((table) => table.plugin === provider);
}

export function itemEntry(provider: string, id: number): IdEntry | undefined {
  return findTable(provider)?.items.find((entry) => entry.id === id);
}

export function functionEntry(provider: string, id: number): IdEntry | undefined {
  return findTable(provider)?.functions.find((entry) => entry.id === id);
}

// A sameAs row is followed to the row it names; a chain that loops or names nothing throws.
export function itemMapping(provider: string, id: number): ItemMapping {
  return follow(mapping.items, tableKey(provider, id), { kind: "none" }) as ItemMapping;
}

export function functionMapping(provider: string, id: number): FunctionMapping {
  return follow(mapping.functions, tableKey(provider, id), { kind: "none" }) as FunctionMapping;
}

function follow<T extends { kind: string }>(rows: Record<string, T>, key: string, absent: T): T {
  const seen = new Set<string>();
  let current = key;
  for (;;) {
    const row = rows[current];
    if (row === undefined) {
      if (current !== key) throw new Error(`mapping.json: ${key} is sameAs ${current}, which has no row`);
      return absent;
    }
    if (row.kind !== "sameAs") return row;
    if (seen.has(current)) throw new Error(`mapping.json: ${key} is a sameAs loop`);
    seen.add(current);
    current = (row as unknown as { of: string }).of;
  }
}

export const isCatalogKey = (name: string): boolean => catalogKeys.has(name);

export function catalogEntry(key: string): CatalogEntry | undefined {
  return CATALOG.find((entry) => entry.key === key);
}

// The click actions a radar label item takes: the schema's click vocabulary less the list-only ones.
export const LABEL_CLICK_ACTIONS: string[] = schemaClickActions().filter((name) => !mapping.listOnlyActions.includes(name));

export const ACTION_TAGS: Record<string, string[]> = mapping.actions;

export const MAPPING_ITEM_KEYS = (): string[] => Object.keys(mapping.items);
export const MAPPING_FUNCTION_KEYS = (): string[] => Object.keys(mapping.functions);

export function schemaClickActions(): string[] {
  const names: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node !== null && typeof node === "object") {
      const record = node as Record<string, unknown>;
      if (typeof record.const === "string") names.push(record.const);
      if (Array.isArray(record.enum)) names.push(...(record.enum as string[]));
      Object.values(record).forEach(walk);
    }
  };
  const tagItem = (labelsSchema as { $defs: { tagItem: { properties: { leftClick: unknown } } } }).$defs.tagItem;
  walk(tagItem.properties.leftClick);
  return [...new Set(names)];
}
