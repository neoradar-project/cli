import test from "node:test";
import assert from "node:assert/strict";

import { buildAreasDataset, parseAreas } from "../src/commands/converter/topsky/topsky-areas";
import { foldSchedules, offsetMinutes } from "../src/commands/converter/topsky/topsky-active";
import { lex } from "../src/commands/converter/topsky/topsky-lexer";
import { parseActive } from "../src/commands/converter/topsky/topsky-active";
import { emptySettings } from "../src/commands/converter/topsky/topsky-settings";

// TopSkyAreas.txt is one file serving five things: the areas the proximity and route probes watch
// and the inhibit areas for the other nets. Every line below is a real UK one.

const EGD064A = [
  "AREA:1:EGD064A",
  "LIMITS:50:660",
  "LABEL:N050.52.46.994:W006.52.33.562:D064A",
  "COORD:N051.20.16.000:W007.11.15.000",
  "COORD:N051.16.16.000:W006.16.43.000",
  "COORD:N050.28.38.000:W006.00.46.000",
  "COORD:N050.17.52.000:W007.05.21.000",
  "ACTIVE:AUP:EGD064A",
];

function parse(lines: string[], zone = "UTC") {
  return parseAreas("TopSkyAreas.txt", lines.join("\n"), zone);
}

function active(line: string) {
  return parseActive(lex("TopSkyAreas.txt", line)[0]);
}

test("the EGD064A block converts end to end", () => {
  const result = parse(EGD064A);

  assert.equal(result.counts.areas, 1);
  const properties = result.features[0].properties!;
  assert.equal(properties.name, "EGD064A");
  assert.equal(properties.kind, "tsa");
  assert.equal(properties.lowerFt, 5000);
  assert.equal(properties.upperFt, 66000);
  assert.deepEqual(properties.activation, [{ when: ["has", "aupAreas", "EGD064A"], aup: "EGD064A" }]);
  assert.equal((properties.label as { text: string }).text, "D064A");
});

test("LIMITS is hundreds of feet and an absent one is the whole column", () => {
  const withLimits = parse(EGD064A).features[0].properties!;
  assert.equal(withLimits.lowerFt, 5000);
  assert.equal(withLimits.upperFt, 66000);

  const without = parse(EGD064A.filter((line) => !line.startsWith("LIMITS"))).features[0].properties!;
  assert.equal(without.lowerFt, 0);
  assert.equal(without.upperFt, 999999);
});

test("a CIRCLE area carries the circle itself, because that is what the containment test uses", () => {
  const result = parse([
    "AREA:1:EBR08",
    "LIMITS:0:15",
    "ACTIVE:1",
    "CIRCLE:N051.05.25.000:E002.39.10.000:2:5",
  ]);

  const properties = result.features[0].properties!;
  const circle = properties.circle as { x: number; y: number; radiusM: number };
  assert.ok(circle);
  assert.ok(Math.abs(circle.radiusM - 2 * 1852) < 1);
  assert.equal(result.counts.circles, 1);
  assert.ok((result.features[0].geometry as GeoJSON.Polygon).coordinates[0].length > 4, "still drawn as a ring");
});

test("the ACTIVE:ID rule keeps only the lists that are not a wildcard", () => {
  assert.deepEqual(active("ACTIVE:ID:*:*:KTAG:*"), {
    kind: "position",
    yours: [],
    notYours: [],
    online: ["KTAG"],
    notOnline: [],
  });
});

test("ACTIVE:1 is always and ACTIVE:AUP names the feed record", () => {
  assert.deepEqual(active("ACTIVE:1"), { kind: "always" });
  assert.deepEqual(active("ACTIVE:AUP:EGD064A"), { kind: "aup", ref: "EGD064A" });
});

test("a schedule keeps its period, its weekdays and its times, and starts life in UTC", () => {
  assert.deepEqual(active("ACTIVE:0101:0329:12345:1630:0729"), {
    kind: "schedule",
    from: "0101",
    to: "0329",
    days: "12345",
    start: "16:30",
    end: "07:29",
    zone: "UTC",
  });
});

test("the ACTIVE:RWY rule is anchored on its ARR and DEP keywords, not a field count", () => {
  assert.deepEqual(active("ACTIVE:RWY:ARR:27L,27R:09L:DEP:27R"), {
    kind: "runways",
    arr: ["27L", "27R"],
    notArr: ["09L"],
    dep: ["27R"],
    notDep: [],
  });
});

test("an ACTIVE line matching no form is dropped rather than left to never activate silently", () => {
  assert.equal(active("ACTIVE:SOMETHING:ELSE"), null);
});

// The UK file splits one schedule at the daylight-saving dates and its own header says it needs a
// yearly edit. One local-time rule needs none, and the fold is self-checking.
test("the DST-split winter and summer ranges fold into one local rule", () => {
  const rules = [
    active("ACTIVE:0101:0329:12345:1630:0729")!,
    active("ACTIVE:0330:1026:12345:1530:0629")!,
    active("ACTIVE:1027:1231:12345:1630:0729")!,
  ];

  const folded = foldSchedules(rules, "Europe/London");

  assert.equal(folded.folded, 1);
  assert.equal(folded.partial, 0);
  assert.equal(folded.rules.length, 1);
  assert.deepEqual(folded.rules[0], {
    kind: "schedule",
    from: "0101",
    to: "1231",
    days: "12345",
    start: "16:30",
    end: "07:29",
    zone: "Europe/London",
  });
});

test("ranges that do not agree once converted are left as the UTC the file wrote", () => {
  const rules = [
    active("ACTIVE:0101:0329:12345:1630:0729")!,
    active("ACTIVE:0330:1026:12345:1400:0629")!,
    active("ACTIVE:1027:1231:12345:1630:0729")!,
  ];

  const folded = foldSchedules(rules, "Europe/London");

  assert.equal(folded.folded, 0);
  assert.equal(folded.partial, 3);
  assert.equal(folded.rules.length, 3);
  assert.ok(folded.rules.every((rule) => rule.kind === "schedule" && rule.zone === "UTC"));
});

// The two halves of a year either side of a summer period share a local time, and folding them
// into one 0101 to 1231 rule would make the area active all summer under the winter times too.
test("two winter halves either side of a summer gap are NOT folded together", () => {
  const rules = [
    active("ACTIVE:0101:0329:67:0000:2359")!,
    active("ACTIVE:0330:1026:67:0000:2359")!,
    active("ACTIVE:1027:1231:67:0000:2359")!,
  ];

  const folded = foldSchedules(rules, "Europe/London");

  assert.equal(folded.folded, 0);
  assert.equal(folded.rules.length, 3);
});

// A night closure writes two ranges per period. Each one folds on its own rather than being
// compared with the other and called a disagreement.
test("two ranges inside one period fold separately", () => {
  const rules = [
    active("ACTIVE:0101:0329:1234567:0000:0600")!,
    active("ACTIVE:0101:0329:1234567:1800:0000")!,
    active("ACTIVE:0330:1026:1234567:2300:0500")!,
    active("ACTIVE:0330:1026:1234567:1700:2300")!,
    active("ACTIVE:1027:1231:1234567:0000:0600")!,
    active("ACTIVE:1027:1231:1234567:1800:0000")!,
  ];

  const folded = foldSchedules(rules, "Europe/London");

  assert.equal(folded.folded, 2);
  assert.equal(folded.partial, 0);
  assert.equal(folded.rules.length, 2);
  const starts = folded.rules
    .map((rule) => (rule.kind === "schedule" ? rule.start : ""))
    .sort();
  assert.deepEqual(starts, ["00:00", "18:00"]);
});

test("the zone offset comes from the platform's own data, one hour apart across the change", () => {
  assert.equal(offsetMinutes("Europe/London", new Date(Date.UTC(2026, 0, 15, 12))), 0);
  assert.equal(offsetMinutes("Europe/London", new Date(Date.UTC(2026, 5, 15, 12))), 60);
});

test("the NO* lines become the inhibits every net honours", () => {
  const result = parse([
    "AREA:S:SOMEZONE",
    "ACTIVE:1",
    "NOMSAW",
    "NOAIW",
    "COORD:N051.00.00.000:W001.00.00.000",
    "COORD:N052.00.00.000:W001.00.00.000",
    "COORD:N052.00.00.000:E000.00.00.000",
  ]);

  const properties = result.features[0].properties!;
  assert.equal(properties.kind, "stcaInhibit");
  assert.deepEqual(properties.inhibits, ["msaw", "aiw"]);
});

test("the per-area buffer overrides are kept as the three-value triples they are", () => {
  const result = parse([...EGD064A, "APW_BUFFER_LAT:5:5:0", "APW_BUFFER_VERT:2000:2000:0"]);

  const properties = result.features[0].properties!;
  assert.deepEqual(properties.apwBufferLatNm, [5, 5, 0]);
  assert.deepEqual(properties.apwBufferVertFt, [2000, 2000, 0]);
});

test("an area with no usable geometry is dropped rather than written as an empty shape", () => {
  const result = parse(["AREA:1:BROKEN", "LIMITS:0:100", "COORD:N051.00.00.000:W001.00.00.000"]);

  assert.equal(result.counts.areas, 0);
  assert.equal(result.features.length, 0);
});

// An area's activation entries are conditions over the session, the language a map's showWhen is written in.
function activationOf(lines: string[], zone = "UTC") {
  return parse([...EGD064A.filter((line) => !line.startsWith("ACTIVE")), ...lines], zone).features[0].properties!.activation;
}

test("ACTIVE:1 is the empty condition, which always holds", () => {
  assert.deepEqual(activationOf(["ACTIVE:1"]), [{ when: [] }]);
});

test("ACTIVE:ID reads the online positions, as a map's does", () => {
  assert.deepEqual(activationOf(["ACTIVE:ID:*:*:KTAG:*"]), [{ when: ["has", "onlinePositions", "KTAG"] }]);
});

test("a schedule is a within, in UTC as the file wrote it", () => {
  assert.deepEqual(activationOf(["ACTIVE:0101:0329:67:0000:2359"]), [
    { when: ["within", "UTC", { from: "0101", to: "0329", days: "67", start: "00:00", end: "23:59" }] },
  ]);
});

test("an ACTIVE:NOTAM line, which the client has no source for, is written unread and never activates", () => {
  assert.deepEqual(activationOf(["ACTIVE:NOTAM:EGTT:EGD012 ACTIVE"]), [{ when: ["unread", "ACTIVE:NOTAM:EGTT:EGD012 ACTIVE"] }]);
});

test("a schedule's own limits and text ride beside its condition", () => {
  const [entry] = activationOf(["ACTIVE:0101:1231:12345:0730:1630:1500:4500:Glider site"]) as Record<string, unknown>[];

  assert.deepEqual(entry.when, ["within", "UTC", { from: "0101", to: "1231", days: "12345", start: "07:30", end: "16:30" }]);
  assert.deepEqual([entry.lowerFt, entry.upperFt, entry.userText], [1500, 4500, "Glider site"]);
});

// A session list is space-joined, so the entry for a name with spaces has them underscored, as the client lists it.
test("an AUP id with spaces is read as one entry of aupAreas, its spaces underscored", () => {
  assert.deepEqual(activationOf(["ACTIVE:AUP:ATA Lakenheath North"]), [
    { when: ["has", "aupAreas", "ATA_Lakenheath_North"], aup: "ATA Lakenheath North" },
  ]);
});

const RING = ["COORD:N051.20.16.000:W007.11.15.000", "COORD:N051.16.16.000:W006.16.43.000", "COORD:N050.28.38.000:W006.00.46.000", "ACTIVE:1"];

test("each area is a map item, shown while it is active or pre-active, its uuid the slug of its name", () => {
  const dataset = buildAreasDataset(parse([...EGD064A, "AREA:1:EGD127 (Day)", ...RING]));

  assert.deepEqual(dataset.origin, { kind: "topsky-areas", file: "TopSkyAreas.txt" });
  assert.deepEqual(dataset.items, [
    { uuid: "area-egd064a", name: "EGD064A", showWhen: ["OR", [["has", "activeAreas", "EGD064A"], ["has", "preActiveAreas", "EGD064A"]]] },
    { uuid: "area-egd127-day", name: "EGD127 (Day)", showWhen: ["OR", [["has", "activeAreas", "EGD127_(Day)"], ["has", "preActiveAreas", "EGD127_(Day)"]]] },
  ]);
  assert.deepEqual(dataset.features.map((f) => f.properties!.uuid), ["area-egd064a", "area-egd127-day"]);
  assert.ok(Object.keys(dataset).indexOf("items") < Object.keys(dataset).indexOf("features"), "the header comes before the features");
});

test("two names with one slug are two items, the second suffixed", () => {
  const result = parse(["AREA:1:EGR(T) SNESS", ...RING, "AREA:1:EGR T SNESS", ...RING]);

  assert.deepEqual(result.features.map((f) => f.properties!.uuid), ["area-egr-t-sness", "area-egr-t-sness-2"]);
});

test("the pre-active time is the area's TIMES, else its category's, else the setting, else TopSky's 600 s", () => {
  const lines = [
    "CATEGORYDEF:DANGER:1:1:0:0:0:0",
    "CATEGORYDEF_TIMES:DANGER:900",
    "AREA:T:OWN", "CATEGORY:DANGER", "TIMES:120", ...RING,
    "AREA:T:CAT", "CATEGORY:DANGER", ...RING,
    "AREA:T:NONE", ...RING,
  ].join("\n");
  const preActive = (setting?: number) => parseAreas("TopSkyAreas.txt", lines, "UTC", setting).features.map((f) => f.properties!.preActiveS);

  assert.deepEqual(preActive(1800), [120, 900, 1800]);
  assert.deepEqual(preActive(), [120, 900, 600]);
});

// The client's area display draws each area in TopSky's look of its state, with TopSky's reduced label.
function settingsWith(colours: Record<string, number[]> = {}, areaDisplay: Record<string, string> = {}, coopans = false) {
  return { ...emptySettings(), colours, areaDisplay, coopans };
}

function displayed(lines: string[], settings = settingsWith()) {
  return parseAreas("TopSkyAreas.txt", lines.join("\n"), "UTC", undefined, settings).features[0].properties!.display as {
    active?: unknown;
    preActive?: unknown;
    label: Record<string, unknown>;
  };
}

const typed = (type: string) => EGD064A.map((line) => line.replace("AREA:1:", `AREA:${type}:`));

test("an AREA:1 area is an unfilled Active_Map_Type_1 border while active and Preactive_Map while pre-active", () => {
  const display = displayed(EGD064A, settingsWith({ Active_Map_Type_1: [120, 0, 0], Preactive_Map: [154, 138, 128] }));

  assert.deepEqual(display.active, { lineStyle: { color: [120, 0, 0] } });
  assert.deepEqual(display.preActive, { lineStyle: { color: [154, 138, 128] } });
});

test("an area writes no lineStyle of its own, so the generic layer draws nothing the display draws", () => {
  const properties = parseAreas("TopSkyAreas.txt", EGD064A.join("\n"), "UTC").features[0].properties!;

  assert.equal(properties.lineStyle, undefined);
  assert.equal(properties.fillStyle, undefined);
});

test("an area colour the settings do not set is the plugin's default", () => {
  const display = displayed(typed("3"));

  assert.deepEqual(display.active, { lineStyle: { color: [220, 205, 121] } });
  assert.deepEqual(display.preActive, { lineStyle: { color: [116, 115, 112] } });
});

test("an AREA:2F area is filled with the 50 percent hatch, TopSky's old default, in Active_RD_Infill_Map in both states", () => {
  const display = displayed(typed("2F"), settingsWith({ Active_Map_Type_2: [80, 80, 80], Active_RD_Infill_Map: [90, 90, 90], Preactive_Map: [1, 2, 3] }));

  assert.deepEqual(display.active, { lineStyle: { color: [80, 80, 80] }, fillStyle: { color: [90, 90, 90], hatch: 12 } });
  assert.deepEqual(display.preActive, { lineStyle: { color: [1, 2, 3] }, fillStyle: { color: [90, 90, 90], hatch: 12 } });
});

test("an AREA:T area takes its category's active and pre-active border, width, fill colour and pattern", () => {
  const display = displayed(["CATEGORYDEF:D:7/2:4:25:9:0:E6", ...typed("T"), "CATEGORY:D"], settingsWith({
    Active_Map_Type_7: [28, 28, 28],
    Active_Map_Type_4: [120, 120, 120],
    Active_Map_Type_9: [140, 140, 140],
    Active_RD_Infill_Map: [90, 90, 90],
  }));

  assert.deepEqual(display.active, { lineStyle: { color: [28, 28, 28], width: 2 }, fillStyle: { color: [120, 120, 120], hatch: 9 } });
  assert.deepEqual(display.preActive, { lineStyle: { color: [140, 140, 140] }, fillStyle: { color: [90, 90, 90], hatch: 6 } });
});

test("an AREA:T area with no category is unfilled in Active_Map, and Preactive_Map while pre-active", () => {
  const display = displayed(typed("T"), settingsWith({ Active_Map: [93, 138, 195], Preactive_Map: [154, 138, 128] }));

  assert.deepEqual(display.active, { lineStyle: { color: [93, 138, 195] } });
  assert.deepEqual(display.preActive, { lineStyle: { color: [154, 138, 128] } });
});

test("the reduced label takes TopSky's defaults for the setup: map text and levels, else levels, user text and the next period", () => {
  assert.deepEqual(displayed(EGD064A).label, { name: false, mapText: true, userText: 0, levels: true, times: false, next: false });
  assert.deepEqual(displayed(EGD064A, settingsWith({}, {}, true)).label, { name: false, mapText: false, userText: 1, levels: true, times: false, next: true });
});

test("the Areas_Label settings say what the reduced label shows, an item needing both enabled and reduced", () => {
  const label = displayed(EGD064A, settingsWith({}, { Areas_Label_Name: "1,1", Areas_Label_MapText: "0,1", Areas_Label_UserText: "2,1", Areas_Label_Times: "1,1" })).label;

  assert.deepEqual(label, { name: true, mapText: false, userText: 2, levels: true, times: true, next: false });
});

test("a category's CATEGORYDEF_LABEL replaces the settings' reduced label for its areas", () => {
  const label = displayed(["CATEGORYDEF:D:0:0:0:0:0:0", "CATEGORYDEF_LABEL:D:1:0:1:0:0:1", ...typed("T"), "CATEGORY:D"]).label;

  assert.deepEqual(label, { name: true, mapText: false, userText: 1, levels: false, times: false, next: true });
});

test("the dataset carries the label font, both text colours and the AUP user text", () => {
  const result = parseAreas("TopSkyAreas.txt", EGD064A.join("\n"), "UTC", undefined, settingsWith(
    { Active_Text_Map: [120, 0, 0], Preactive_Text_Map: [155, 147, 138] },
    { Areas_Label_Font: "Arial", Areas_Label_FontSize: "9" },
    true
  ));

  assert.deepEqual(buildAreasDataset(result).display, {
    font: "Arial",
    fontSize: 9,
    aupUserText: "AUP",
    activeText: [120, 0, 0],
    preActiveText: [155, 147, 138],
  });
});
