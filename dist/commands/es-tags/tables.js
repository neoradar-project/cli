"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAPPING_FUNCTION_KEYS = exports.MAPPING_ITEM_KEYS = exports.ACTION_TAGS = exports.LABEL_CLICK_ACTIONS = exports.isCatalogKey = exports.tableKey = exports.providerOf = exports.LABELS_SCHEMA = exports.CATALOG = exports.PLUGIN_TABLES = exports.EUROSCOPE = void 0;
exports.findTable = findTable;
exports.itemEntry = itemEntry;
exports.functionEntry = functionEntry;
exports.itemMapping = itemMapping;
exports.functionMapping = functionMapping;
exports.catalogEntry = catalogEntry;
exports.schemaClickActions = schemaClickActions;
const euroscope_builtin_json_1 = __importDefault(require("../../definitions/es-tags/euroscope-builtin.json"));
const topsky_json_1 = __importDefault(require("../../definitions/es-tags/topsky.json"));
const uk_controller_plugin_json_1 = __importDefault(require("../../definitions/es-tags/uk-controller-plugin.json"));
const ccds_r_json_1 = __importDefault(require("../../definitions/es-tags/ccds-r.json"));
const neoradar_catalog_json_1 = __importDefault(require("../../definitions/es-tags/neoradar-catalog.json"));
const mapping_json_1 = __importDefault(require("../../definitions/es-tags/mapping.json"));
const labels_schema_json_1 = __importDefault(require("../../definitions/labels.schema.json"));
// The provider a TAGITEM line names for an id EuroScope itself registered (its plugin field is empty).
exports.EUROSCOPE = "EuroScope";
const mapping = mapping_json_1.default;
exports.PLUGIN_TABLES = [euroscope_builtin_json_1.default, topsky_json_1.default, uk_controller_plugin_json_1.default, ccds_r_json_1.default].map((table) => ({
    ...table,
    plugin: table.plugin === "" ? exports.EUROSCOPE : table.plugin,
}));
exports.CATALOG = neoradar_catalog_json_1.default.items;
const catalogKeys = new Set(exports.CATALOG.map((entry) => entry.key));
exports.LABELS_SCHEMA = labels_schema_json_1.default;
const providerOf = (pluginField) => (pluginField === "" ? exports.EUROSCOPE : pluginField);
exports.providerOf = providerOf;
const tableKey = (provider, id) => `${provider}|${id}`;
exports.tableKey = tableKey;
function findTable(provider) {
    return exports.PLUGIN_TABLES.find((table) => table.plugin === provider);
}
function itemEntry(provider, id) {
    return findTable(provider)?.items.find((entry) => entry.id === id);
}
function functionEntry(provider, id) {
    return findTable(provider)?.functions.find((entry) => entry.id === id);
}
// A sameAs row is followed to the row it names; a chain that loops or names nothing throws.
function itemMapping(provider, id) {
    return follow(mapping.items, (0, exports.tableKey)(provider, id), { kind: "none" });
}
function functionMapping(provider, id) {
    return follow(mapping.functions, (0, exports.tableKey)(provider, id), { kind: "none" });
}
function follow(rows, key, absent) {
    const seen = new Set();
    let current = key;
    for (;;) {
        const row = rows[current];
        if (row === undefined) {
            if (current !== key)
                throw new Error(`mapping.json: ${key} is sameAs ${current}, which has no row`);
            return absent;
        }
        if (row.kind !== "sameAs")
            return row;
        if (seen.has(current))
            throw new Error(`mapping.json: ${key} is a sameAs loop`);
        seen.add(current);
        current = row.of;
    }
}
const isCatalogKey = (name) => catalogKeys.has(name);
exports.isCatalogKey = isCatalogKey;
function catalogEntry(key) {
    return exports.CATALOG.find((entry) => entry.key === key);
}
// The click actions a radar label item takes: the schema's click vocabulary less the list-only ones.
exports.LABEL_CLICK_ACTIONS = schemaClickActions().filter((name) => !mapping.listOnlyActions.includes(name));
exports.ACTION_TAGS = mapping.actions;
const MAPPING_ITEM_KEYS = () => Object.keys(mapping.items);
exports.MAPPING_ITEM_KEYS = MAPPING_ITEM_KEYS;
const MAPPING_FUNCTION_KEYS = () => Object.keys(mapping.functions);
exports.MAPPING_FUNCTION_KEYS = MAPPING_FUNCTION_KEYS;
function schemaClickActions() {
    const names = [];
    const walk = (node) => {
        if (Array.isArray(node)) {
            node.forEach(walk);
        }
        else if (node !== null && typeof node === "object") {
            const record = node;
            if (typeof record.const === "string")
                names.push(record.const);
            if (Array.isArray(record.enum))
                names.push(...record.enum);
            Object.values(record).forEach(walk);
        }
    };
    const tagItem = labels_schema_json_1.default.$defs.tagItem;
    walk(tagItem.properties.leftClick);
    return [...new Set(names)];
}
//# sourceMappingURL=tables.js.map