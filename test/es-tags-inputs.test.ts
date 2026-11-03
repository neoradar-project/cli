import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { convertTags } from "../src/commands/convert-tags";
import { readDecisions } from "../src/commands/es-tags/decisions";
import { readEuroScopeFile } from "../src/commands/es-tags/read";
import { profileScreenKey, profileScreens, readAsrFamily, readProfile, resolveProfilePath } from "../src/commands/es-tags/inputs";
import { PromptIo } from "../src/commands/es-tags/prompt";

const fixtures = path.resolve(__dirname, "..", "..", "test", "fixtures", "es-tags");
const lf = (file: string): string => fs.readFileSync(file, "utf-8").replace(/\r\n/g, "\n");

// A made-up EuroScope tree: Area/Test/Fixture.prf names files under Data/ as \..\..\Data\..., as a real profile does.
function euroscopeTree(profileLines?: string[]): { root: string; profile: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-es-profile-"));
  const write = (relative: string, text: string) => {
    const file = path.join(root, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write("Data/Settings/Tags.txt", fs.readFileSync(path.join(fixtures, "Tags.txt"), "latin1"));
  write("Data/Settings/General.txt", fs.readFileSync(path.join(fixtures, "General.txt"), "latin1"));
  write("Data/ASR/Radar 1.asr", "DisplayTypeName:Standard ES radar screen\r\nTAGFAMILY:Fixture\r\n");
  write("Data/ASR/Radar 2.asr", "TAGFAMILY:Fixture\r\n");
  write("Data/ASR/Tower.asr", "TAGFAMILY:Other\r\n");
  const lines = profileLines ?? [
    "Settings\tSettingsfile\t\\..\\..\\Data\\Settings\\General.txt",
    "Settings\tSettingsfileTAGS\t\\..\\..\\Data\\Settings\\Tags.txt",
    "RecentFiles\tRecent1\t\\..\\..\\Data\\ASR\\Tower.asr",
    "ASRFastKeys\t2\t\\..\\..\\Data\\ASR\\Radar 2.asr",
    "ASRFastKeys\t1\t\\..\\..\\Data\\ASR\\Radar 1.asr",
    "ASRFastKeys\t3\t\\..\\..\\Data\\ASR\\Tower.asr",
  ];
  write("Area/Test/Fixture.prf", lines.join("\r\n") + "\r\n");
  return { root, profile: path.join(root, "Area", "Test", "Fixture.prf") };
}

const neverAsks: PromptIo = { ask: async () => assert.fail("asked a question the inputs answer"), print: () => undefined };

function outputs(root: string) {
  return {
    out: path.join(root, "out", "Fixture.airborne.json"),
    report: path.join(root, "out", "Fixture.report.md"),
    decisions: path.join(root, "decisions.json"),
    questions: path.join(root, "questions.md"),
  };
}

const withDecisions = (root: string) => fs.copyFileSync(path.join(fixtures, "decisions.json"), path.join(root, "decisions.json"));

test("a profile path that starts with \\..\\..\\ is relative to the profile's folder, as EuroScope reads it", () => {
  const { root, profile } = euroscopeTree();
  assert.equal(resolveProfilePath(profile, "\\..\\..\\Data\\Settings\\Tags.txt"), path.join(root, "Data", "Settings", "Tags.txt"));
  assert.equal(resolveProfilePath(profile, "C:\\Elsewhere\\Tags.txt"), path.normalize("C:\\Elsewhere\\Tags.txt"));
});

test("AUncProfilePath_IsAbsolute_AndResolvesAsItself", () => {
  const { profile } = euroscopeTree();
  assert.equal(resolveProfilePath(profile, "\\\\server\\share\\Data\\Tags.txt"), path.normalize("\\\\server\\share\\Data\\Tags.txt"));
});

test("AProfilePath_ClimbingPastTheDriveRoot_IsRefused_NotClamped", () => {
  const { profile } = euroscopeTree();
  const climb = path.relative(path.parse(profile).root, path.dirname(profile)).split(path.sep).filter(Boolean).length + 1;
  assert.throws(() => resolveProfilePath(profile, "\\" + "..\\".repeat(climb) + "Tags.txt"), /climbs above the root of/);
});

test("the profile names the Tags.txt and the General settings, the ASR the family, and the report says where each came from", async () => {
  const { root, profile } = euroscopeTree();
  withDecisions(root);
  const asr = path.join(root, "Data", "ASR", "Radar 1.asr");
  const result = await convertTags({ profile, asr, ...outputs(root) }, neverAsks);
  assert.equal(result.ok, true);
  const report = lf(result.report);
  assert.ok(report.includes(`- Input Profile: ${profile}`));
  assert.ok(report.includes(`- Input Tags.txt: ${path.join(root, "Data", "Settings", "Tags.txt")} (profile)`));
  assert.ok(report.includes(`- Input General settings: ${path.join(root, "Data", "Settings", "General.txt")} (profile)`));
  assert.ok(report.includes(`- Input Tag family: Fixture (ASR ${asr})`));
  assert.ok(report.includes("EuroScope option m_AllowConcernedACTagDown: 0"), "the profile's General settings were read");
});

test("an override wins over the profile, one input each", async () => {
  const { root, profile } = euroscopeTree();
  withDecisions(root);
  const tags = path.join(fixtures, "Tags.txt");
  const result = await convertTags({ profile, tags, family: "Fixture", ...outputs(root) }, neverAsks);
  const report = lf(result.report);
  assert.ok(report.includes(`- Input Tags.txt: ${tags} (override)`));
  assert.ok(report.includes("- Input Tag family: Fixture (override)"));
});

test("ProfileNamingAMissingFile_IsRefused, naming the line and the file", async () => {
  const { root, profile } = euroscopeTree(["Settings\tSettingsfile\t\\..\\..\\Data\\Settings\\General.txt", "Settings\tSettingsfileTAGS\t\\..\\..\\Data\\Settings\\Nope.txt"]);
  await assert.rejects(convertTags({ profile, family: "Fixture", ...outputs(root) }, neverAsks), /names .*Nope\.txt as SettingsfileTAGS, and it does not exist/);
  const noTagsLine = euroscopeTree(["Settings\tSettingsfile\t\\..\\..\\Data\\Settings\\General.txt"]);
  await assert.rejects(convertTags({ profile: noTagsLine.profile, family: "Fixture", ...outputs(noTagsLine.root) }, neverAsks), /has no "Settings SettingsfileTAGS" line/);
});

test("without a profile, --tags and a family are required", async () => {
  await assert.rejects(convertTags({ family: "Fixture" }, neverAsks), /--tags is required without --profile/);
  await assert.rejects(convertTags({ tags: path.join(fixtures, "Tags.txt") }, neverAsks), /--family or --asr is required without --profile/);
});

test("an ASR's TAGFAMILY line names the family; one with none is refused", () => {
  const { root } = euroscopeTree();
  assert.equal(readAsrFamily(path.join(root, "Data", "ASR", "Radar 1.asr")), "Fixture");
  const empty = path.join(root, "Data", "ASR", "Empty.asr");
  fs.writeFileSync(empty, "DisplayTypeName:Standard ES radar screen\r\n");
  assert.throws(() => readAsrFamily(empty), /has no TAGFAMILY line/);
});

test("ProfileScreens_AreItsFastKeysInKeyOrder, else its recent ASRs", () => {
  const { profile } = euroscopeTree();
  assert.deepEqual(
    profileScreens(readProfile(profile)).map((screen) => [screen.key, path.basename(screen.asr), screen.family]),
    [["fast key 1", "Radar 1.asr", "Fixture"], ["fast key 2", "Radar 2.asr", "Fixture"], ["fast key 3", "Tower.asr", "Other"]],
  );
  const recentOnly = euroscopeTree(["RecentFiles\tRecent1\t\\..\\..\\Data\\ASR\\Tower.asr", "RecentFiles\tRecent2\t\\..\\..\\Data\\ASR\\Tower.asr"]);
  assert.deepEqual(profileScreens(readProfile(recentOnly.profile)).map((screen) => [screen.key, screen.family]), [["recent 1", "Other"]]);
});

test("ScreenChoice_IsAskedGroupedByFamily_SavedByProfile_AndNotAskedAgain", async () => {
  const { root, profile } = euroscopeTree();
  withDecisions(root);
  const printed: string[] = [];
  let asked = 0;
  const io: PromptIo = {
    ask: async () => {
      asked++;
      return "1";
    },
    print: (text) => printed.push(text),
  };
  const result = await convertTags({ profile, ...outputs(root) }, io);
  assert.equal(result.ok, true);
  assert.equal(asked, 1);
  assert.ok(printed.some((line) => line.includes("1) Fixture: fast key 1 Radar 1, fast key 2 Radar 2")));
  assert.ok(printed.some((line) => line.includes("2) Other: fast key 3 Tower")));
  assert.deepEqual(readDecisions(path.join(root, "decisions.json"))["screen|Area\\Test\\Fixture.prf"], { name: "the screen of Fixture.prf to convert", answer: { choice: "Fixture" } });

  const again = await convertTags({ profile, ...outputs(root) }, neverAsks);
  assert.equal(again.ok, true);
  assert.ok(lf(again.report).includes("- Input Tag family: Fixture (decisions file)"));
});

test("NoScreenChosen_WithoutATerminal_FailsListingTheScreens, and never guesses", async () => {
  const { root, profile } = euroscopeTree();
  const printed: string[] = [];
  const result = await convertTags({ profile, yes: true, ...outputs(root) }, { ask: async () => assert.fail("asked"), print: (text) => printed.push(text) });
  assert.equal(result.ok, false);
  assert.deepEqual(result.open, ["screen|Area\\Test\\Fixture.prf"]);
  assert.ok(!fs.existsSync(result.out));
  assert.ok(lf(result.questions).includes("1. `Fixture: fast key 1 Radar 1, fast key 2 Radar 2`"));
  assert.ok(printed.some((line) => line.includes("pass --asr or --family")));
});

test("a profile with no fast key and no recent ASR is refused, asking for --asr", async () => {
  const { root, profile } = euroscopeTree(["Settings\tSettingsfile\t\\..\\..\\Data\\Settings\\General.txt", "Settings\tSettingsfileTAGS\t\\..\\..\\Data\\Settings\\Tags.txt"]);
  await assert.rejects(convertTags({ profile, yes: true, ...outputs(root) }, neverAsks), /lists no fast key or recent ASR; pass --asr/);
});

test("a profile whose file name has a space keeps its whole name in the screen key", async () => {
  const { root, profile } = euroscopeTree();
  const spaced = path.join(path.dirname(profile), "South Central.prf");
  fs.renameSync(profile, spaced);
  const result = await convertTags({ profile: spaced, yes: true, ...outputs(root) }, neverAsks);
  assert.deepEqual(result.open, ["screen|Area\\Test\\South Central.prf"]);
});

test("TwoProfilesWithTheSameFileName_InDifferentFolders_DoNotShareASavedScreenChoice, and the key is the path under the EuroScope root", async () => {
  const { root, profile } = euroscopeTree();
  const other = path.join(root, "Area", "Other", "Fixture.prf");
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.copyFileSync(profile, other);
  const first = await convertTags({ profile, yes: true, ...outputs(root) }, neverAsks);
  const second = await convertTags({ profile: other, yes: true, ...outputs(root) }, neverAsks);
  assert.deepEqual([first.open, second.open], [["screen|Area\\Test\\Fixture.prf"], ["screen|Area\\Other\\Fixture.prf"]]);
});

test("AProfileWhoseSettingsPathsNameNoRoot_KeysItsScreenChoiceOnItsFullPath", () => {
  const { profile } = euroscopeTree(["Settings\tSettingsfile\tC:\\Elsewhere\\General.txt"]);
  assert.equal(profileScreenKey(readProfile(profile)), `screen|${path.normalize(profile)}`);
});

test("EuroScopeFiles_AreReadAsWindows1252_NotLatin1: byte 0x80 is a euro sign, 0x95 a bullet", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-es-cp1252-"));
  const file = path.join(dir, "Tags.txt");
  fs.writeFileSync(file, Buffer.concat([Buffer.from("TAGFAMILY:Price "), Buffer.from([0x80, 0x95]), Buffer.from("\r\n")]));
  assert.equal(readEuroScopeFile(file), "TAGFAMILY:Price \u20ac\u2022\r\n");
  assert.equal(readAsrFamily(file), "Price \u20ac\u2022");
});
