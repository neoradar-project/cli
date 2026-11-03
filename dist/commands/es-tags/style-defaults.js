"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.hoistStyleDefaults = hoistStyleDefaults;
const util_1 = require("util");
// The keys that choose a style variant; styleDefaults takes every other style-variant key.
const SELECTORS = new Set(["description", "applyWhen", "applyToAttentionStates", "applyToFilterStates", "applyToIsDeparture", "applyToIsArrival"]);
// Every style key that has the same value in every variant moves into styleDefaults, which each variant inherits
// key by key; a key that differs, or that some variant lacks, stays in the variants.
function hoistStyleDefaults(variants) {
    const styleDefaults = {};
    if (variants.length === 0)
        return { styleDefaults, styleVariants: variants };
    for (const [key, value] of Object.entries(variants[0])) {
        if (SELECTORS.has(key))
            continue;
        if (variants.every((variant) => key in variant && (0, util_1.isDeepStrictEqual)(variant[key], value)))
            styleDefaults[key] = value;
    }
    const styleVariants = variants.map((variant) => Object.fromEntries(Object.entries(variant).filter(([key]) => !(key in styleDefaults))));
    return { styleDefaults, styleVariants };
}
//# sourceMappingURL=style-defaults.js.map