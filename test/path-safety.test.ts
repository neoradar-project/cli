import test from "node:test";
import assert from "node:assert/strict";

import { assertSafeNamespace, isSafeSegment, sanitiseSegment } from "../src/helper/path-safety";

// Mirrors the client's PackagePathSafetyTests for IsSafeSegment.
const SAFE = ["egxx", "UK-Sector-File", "fonts", "RobotoMono.fnt", "Approach Radar_1.stp", "my.application"];
const NOT_SAFE: Array<string | null | undefined> = [
  null, undefined, "", " ", ".", "..", ".staging", "a/b", "a\x5cb", "C:", "C:\x5cWindows", "/etc", "bad\0name",
  "Evil.app", "Evil.APP", "Evil.App", "egxx.", "egxx ", "egxx. ",
];

test("isSafeSegment_OneOrdinaryName_IsSafe", () => {
  for (const value of SAFE) assert.equal(isSafeSegment(value), true, value);
});

test("isSafeSegment_AnythingButOneName_IsNotSafe", () => {
  for (const value of NOT_SAFE) assert.equal(isSafeSegment(value), false, String(value));
});

test("isSafeSegment_CharactersWindowsForbidsInAFileName_AreNotSafe", () => {
  for (const value of ["a*b", "a?b", 'a"b', "a<b", "a>b", "a|b", "a\tb", "a\nb"]) assert.equal(isSafeSegment(value), false, JSON.stringify(value));
});

test("sanitiseSegment_NameWithUnsafeCharacters_YieldsASafeSegment", () => {
  assert.equal(sanitiseSegment("A/B"), "a_b");
  assert.equal(sanitiseSegment("X: Y"), "x_y");
  assert.equal(sanitiseSegment(".foo"), "foo");
  assert.equal(sanitiseSegment("Evil.app"), "evil");
  assert.equal(sanitiseSegment("My  Package"), "my_package");
  assert.equal(sanitiseSegment("egxx. "), "egxx");
});

test("sanitiseSegment_NothingSafeToKeep_IsUndefined", () => {
  for (const value of ["", "   ", "///", "...", ":", ".app"]) assert.equal(sanitiseSegment(value), undefined, value);
});

test("sanitiseSegment_EveryResult_IsSafe", () => {
  for (const value of [...SAFE, ...NOT_SAFE.filter((v): v is string => typeof v === "string"), "a/b/c.app", "..x..", " . "]) {
    const result = sanitiseSegment(value);
    if (result !== undefined) assert.equal(isSafeSegment(result), true, value);
  }
});

test("assertSafeNamespace_UnsafeValue_NamesTheFieldAndTheRule", () => {
  assert.throws(() => assertSafeNamespace("a/b", "manifest.json namespace"), /manifest\.json namespace "a\/b" must be one safe folder name/);
  assert.doesNotThrow(() => assertSafeNamespace("egxx", "manifest.json namespace"));
});
