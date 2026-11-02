import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { SLOTS_BY_TYPE, TAG_TYPES, findFamily, parseTagsFile, slotMeaning } from "../src/commands/es-tags/tags-file";

const fixture = fs.readFileSync(path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags", "Tags.txt"), "latin1");

test("the 24 TAGTYPE slots are EuroScope's eight tag types at three levels each, as CTagHierarchy builds them", () => {
  const expected: [number, string, string][] = [
    [0, "Correlated A+C mode", "untagged"],
    [1, "Correlated A+C mode", "tagged"],
    [2, "Correlated A+C mode", "detailed"],
    [3, "Primary only", "untagged"],
    [4, "Correlated S mode", "untagged"],
    [5, "Flight plan track", "untagged"],
    [6, "Ground S mode", "untagged"],
    [7, "Ground no radar", "untagged"],
    [8, "Primary only", "tagged"],
    [9, "Primary only", "detailed"],
    [10, "Uncorrelated A+C mode", "untagged"],
    [11, "Uncorrelated A+C mode", "tagged"],
    [12, "Uncorrelated A+C mode", "detailed"],
    [13, "Uncorrelated S mode", "untagged"],
    [14, "Uncorrelated S mode", "tagged"],
    [15, "Uncorrelated S mode", "detailed"],
    [16, "Correlated S mode", "tagged"],
    [17, "Correlated S mode", "detailed"],
    [18, "Flight plan track", "tagged"],
    [19, "Flight plan track", "detailed"],
    [20, "Ground S mode", "tagged"],
    [21, "Ground S mode", "detailed"],
    [22, "Ground no radar", "tagged"],
    [23, "Ground no radar", "detailed"],
  ];
  for (const [slot, type, level] of expected) {
    const meaning = slotMeaning(slot);
    assert.deepEqual([TAG_TYPES[meaning.tagType], meaning.level], [type, level], `slot ${slot}`);
  }
  assert.equal(new Set(SLOTS_BY_TYPE.flat()).size, 24);
  assert.throws(() => slotMeaning(24), /not one of EuroScope's 24/);
});

test("a family's slots and items are read in file order", () => {
  const families = parseTagsFile(fixture);
  assert.deepEqual(families.map((family) => family.name), ["Fixture", "Other"]);
  const family = findFamily(families, "Fixture");
  assert.equal(family.slots.length, 24);
  assert.deepEqual(family.slots[0].items.map((item) => item.itemId), [72, 22, 33, 52, 1, 0, 101, 19, 7]);
});

test("every TAGITEM field lands where EuroScope's writer put it", () => {
  const slot0 = findFamily(parseTagsFile(fixture), "Fixture").slots[0];
  assert.deepEqual(slot0.items[1], {
    line: 5,
    itemId: 22,
    text: "",
    primary: true,
    separatorBefore: false,
    leftFunction: 29,
    rightFunction: 12,
    itemPlugin: "TopSky plugin",
    minimumPosition: 0,
    defaultVisible: true,
    leftFunctionPlugin: "",
    rightFunctionPlugin: "TopSky plugin",
    colourMode: 0,
  });
  assert.equal(slot0.items[2].defaultVisible, false);
  assert.equal(slot0.items[3].separatorBefore, true);
  assert.equal(slot0.items[3].colourMode, 5);
  const tagged = findFamily(parseTagsFile(fixture), "Fixture").slots[1];
  assert.equal(tagged.items[5].minimumPosition, 4);
});

test("a free text holding a colon is read whole, because the fields after it are counted from the end", () => {
  const slot0 = findFamily(parseTagsFile(fixture), "Fixture").slots[0];
  assert.equal(slot0.items[4].itemId, 1);
  assert.equal(slot0.items[4].text, "A:B");
  assert.equal(slot0.items[4].separatorBefore, true);
});

test("the TAGTYPE line's two numbers are the primary item's index and its line", () => {
  const slot = findFamily(parseTagsFile(fixture), "Fixture").slots.find((candidate) => candidate.slot === 1)!;
  assert.equal(slot.primaryIndex, 1);
  assert.equal(slot.items[slot.primaryIndex].primary, true);
  assert.equal(slot.primaryLine, 0);
});

test("CRLF line ends read as LF ones", () => {
  assert.deepEqual(parseTagsFile(fixture.replace(/\n/g, "\r\n")), parseTagsFile(fixture));
});

const refused: [string, string, RegExp][] = [
  ["a TAGITEM before any TAGTYPE", "TAGFAMILY:X\nTAGITEM:9::1:0:0:0::0:1:::1", /line 2: TAGITEM before any TAGTYPE/],
  ["a TAGTYPE before any family", "TAGTYPE:0:0:0", /line 1: TAGTYPE before any TAGFAMILY/],
  ["a short TAGITEM", "TAGFAMILY:X\nTAGTYPE:0:0:0\nTAGITEM:9::1:0", /line 3: a TAGITEM has 12 fields/],
  ["a TAGITEM id that is no number", "TAGFAMILY:X\nTAGTYPE:0:0:0\nTAGITEM:x::1:0:0:0::0:1:::1", /line 3: the item id is not a number/],
  ["a slot outside the 24", "TAGFAMILY:X\nTAGTYPE:24:0:0", /slot 24 is not one of EuroScope's 24/],
  ["a slot written twice", "TAGFAMILY:X\nTAGTYPE:0:0:0\nTAGTYPE:0:0:0", /line 3: family X has TAGTYPE 0 twice/],
  ["a TAGITEM after the END that closes the section", "TAGFAMILY:X\nTAGTYPE:0:0:0\nEND\nTAGITEM:9::1:0:0:0::0:1:::1", /line 4: TAGITEM before any TAGTYPE/],
  ["a line of another kind","TAGFAMILY:X\nSOMETHING", /line 2: not a TAGFAMILY, TAGTYPE or TAGITEM line/],
];

for (const [what, text, reason] of refused) {
  test(`${what} is refused with its line number`, () => {
    assert.throws(() => parseTagsFile(text), reason);
  });
}

test("a family the file does not hold is refused, naming the ones it does", () => {
  assert.throws(() => findFamily(parseTagsFile(fixture), "Nope"), /no TAGFAMILY Nope; the file holds Fixture, Other/);
});
