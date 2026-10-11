"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPluginMapColour = isPluginMapColour;
exports.pluginDefaultColour = pluginDefaultColour;
// The plugin colours a maps file may name without a COLORDEF, as the Developer Guide lists them
// for the COLOR line, each with the plugin's own default: Setup_COOPANS=0 first, then
// Setup_COOPANS=1. The values are the "Default value" columns of TopSky_Developer_Guide_Settings.xlsx
// for TopSky 2.6. Inactive_Sector is on the guide's list and absent from the spreadsheet, so it
// has no default here.
const PLUGIN_MAP_COLOURS = {
    Active_Map: [[70, 90, 135], [198, 174, 58]],
    Active_Map_Type_1: [[1, 1, 1], [87, 87, 164]],
    Active_Map_Type_2: [[90, 90, 90], [80, 162, 74]],
    Active_Map_Type_3: [[220, 205, 121], [179, 180, 180]],
    Active_Map_Type_4: [[121, 66, 133], [200, 53, 18]],
    Active_Map_Type_5: [[51, 102, 152], [198, 174, 58]],
    Active_Map_Type_6: [[114, 69, 58], [114, 69, 58]],
    Active_Map_Type_7: [[138, 20, 12], [138, 20, 12]],
    Active_Map_Type_8: [[195, 186, 69], [195, 186, 69]],
    Active_Map_Type_9: [[220, 125, 25], [220, 125, 25]],
    Active_Map_Type_10: [[255, 255, 255], [255, 255, 255]],
    Active_Map_Type_11: [[51, 134, 49], [51, 134, 49]],
    Active_Map_Type_12: [[41, 102, 255], [41, 102, 255]],
    Active_Map_Type_13: [[100, 160, 100], [100, 160, 100]],
    Active_Map_Type_14: [[141, 184, 236], [141, 184, 236]],
    Active_Map_Type_15: [[227, 213, 29], [227, 213, 29]],
    Active_Map_Type_16: [[60, 60, 60], [60, 60, 60]],
    Active_Map_Type_17: [[155, 155, 155], [155, 155, 155]],
    Active_Map_Type_18: [[183, 26, 19], [183, 26, 19]],
    Active_Map_Type_19: [[120, 91, 65], [120, 91, 65]],
    Active_Map_Type_20: [[138, 69, 58], [138, 69, 58]],
    Active_RD_Infill_Map: [[165, 160, 160], [90, 90, 90]],
    Active_RD_Map: [[124, 20, 13], [150, 41, 43]],
    Active_Sector: [[153, 154, 149], [52, 58, 62]],
    Active_Text_Map: [[210, 211, 211], [190, 190, 190]],
    East_NAT_Map: [[180, 180, 1], [180, 180, 1]],
    Map_1: [[121, 66, 133], [80, 95, 95]],
    Map_2: [[115, 115, 112], [44, 44, 44]],
    Map_3: [[213, 241, 155], [100, 108, 111]],
    Map_4: [[164, 164, 157], [52, 58, 62]],
    Map_Border: [[117, 117, 117], [134, 134, 135]],
    Map_Hotspot: [[72, 72, 70], [87, 139, 200]],
    Map_Info: [[217, 217, 216], [150, 150, 150]],
    Map_Land: [[133, 133, 138], [140, 140, 0]],
    Map_Symbol: [[55, 55, 55], [110, 130, 140]],
    Preactive_Map: [[116, 115, 112], [154, 138, 128]],
    Preactive_Text_Map: [[210, 211, 212], [149, 208, 146]],
    Predisplay_Map: [[190, 190, 190], [175, 130, 130]],
    Rwy_App_Line_Inuse: [[220, 220, 220], [82, 190, 115]],
    Rwy_App_Line_Not_Inuse: [[220, 205, 121], [135, 135, 70]],
    West_NAT_Map: [[40, 140, 255], [40, 140, 255]],
    Inactive_Sector: null,
};
// Whether a maps file may use this name with no COLORDEF.
function isPluginMapColour(name) {
    return Object.prototype.hasOwnProperty.call(PLUGIN_MAP_COLOURS, name);
}
function pluginDefaultColour(name, coopans) {
    if (!isPluginMapColour(name))
        return null;
    const defaults = PLUGIN_MAP_COLOURS[name];
    return defaults ? [...defaults[coopans ? 1 : 0]] : null;
}
//# sourceMappingURL=topsky-plugin-colours.js.map