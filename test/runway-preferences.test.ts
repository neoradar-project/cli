import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { convert } from "../src/commands/convert";
import { emitServerDataset, PATH_RULES_FILENAME, refusedRunwayPreferences, runServerDatasetStep, ServerDatasetNse } from "../src/helper/server-dataset";
import { readRunwayPreferences, RUNWAY_PREFERENCES_FILENAME, RUNWAY_PREFERENCES_SCHEMA } from "../src/helper/runway-preferences";
import { ATCData } from "../src/definitions/package-atc-data";
import { CLI_ROOT, siblingFile } from "./sibling-repos";

const nse: ServerDatasetNse = { position: [], procedure: [], vor: [], ndb: [], fix: [], airport: [] };
const atc = {} as unknown as ATCData;

function environment(namespace = "egxx"): string {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-runwayprefs-"));
  fs.mkdirSync(path.join(envDir, "package", "datasets"), { recursive: true });
  fs.writeFileSync(path.join(envDir, "package", "manifest.json"), JSON.stringify({ version: "1.0.0", namespace }));
  fs.writeFileSync(path.join(envDir, "package", "datasets", "atc-data.json"), "{}");
  return envDir;
}

function withEnvironment(run: (envDir: string) => void, namespace?: string): void {
  const envDir = environment(namespace);
  try {
    run(envDir);
  } finally {
    fs.rmSync(envDir, { recursive: true, force: true });
  }
}

const write = (envDir: string, text: string): void => fs.writeFileSync(path.join(envDir, RUNWAY_PREFERENCES_FILENAME), text);
const emitted = (envDir: string): string => fs.readFileSync(emitServerDataset(envDir, atc, nse), "utf-8");

const document = {
  vacc: "EGXX",
  description: "worked",
  airports: {
    EGLL: {
      timezone: "Europe/London",
      configurations: [
        {
          name: "NIGHT",
          when: { localTime: { from: "23:30", to: "06:00" }, maxTailwind: 5, days: ["mon", "fri"] },
          mode: "alternates",
          alternation: {
            periodDays: 7,
            epoch: "2026-01-05",
            changeAt: "06:00",
            phases: [
              { departure: ["27R"], arrival: ["27R"] },
              { departure: ["09L"], arrival: [] },
            ],
          },
        },
        { name: "LVP", when: { maxVisibility: 550, maxCeiling: 200, maxCrosswind: 15, minHeadwind: 0 }, mode: "fixed", runways: { departure: ["27R"], arrival: ["27L"] } },
        { name: "EAST", mode: "fixed", runways: { departure: ["09R"], arrival: ["09L"] } },
      ],
    },
  },
};

// One configuration of EGLL replaced, so each refusal names a path inside an otherwise valid document.
const withConfiguration = (configuration: Record<string, unknown>): string =>
  JSON.stringify({ vacc: "egxx", airports: { EGLL: { timezone: "Europe/London", configurations: [configuration] } } });
const fixed = { name: "EAST", mode: "fixed", runways: { departure: ["09R"], arrival: ["09L"] } };
const alternation = { periodDays: 7, epoch: "2026-01-05", phases: [{ departure: ["27R"], arrival: ["27L"] }, { departure: ["27L"], arrival: ["27R"] }] };

test("a runwayPreferences file beside the package is carried in the envelope under runwayPreferences, as the server reads it", () => {
  withEnvironment((envDir) => {
    write(envDir, JSON.stringify({ $schema: RUNWAY_PREFERENCES_SCHEMA, ...document }, null, 2));
    const raw = emitted(envDir);
    assert.ok(raw.includes(`"areaActivation":{},"runwayPreferences":${JSON.stringify(document)},"atcData":`));
    assert.deepEqual(JSON.parse(raw).runwayPreferences, document);
    assert.equal(JSON.parse(raw).formatVersion, 1);
  });
});

test("a runwayPreferences file is carried after the pathRules file when the package has both", () => {
  withEnvironment((envDir) => {
    write(envDir, JSON.stringify(document));
    fs.writeFileSync(path.join(envDir, PATH_RULES_FILENAME), `{"vacc":"egxx","rules":{"levelBandFpm":300}}`);
    assert.ok(emitted(envDir).includes(`"pathRules":{"vacc":"egxx","rules":{"levelBandFpm":300}},"runwayPreferences":${JSON.stringify(document)},"atcData":`));
  });
});

const combined = {
  vacc: "egxx",
  airports: {
    EGKK: { timezone: "Europe/London", description: "exclusions alone", exclude: [{ runways: ["08L", "26R"] }] },
    EGCC: {
      timezone: "Europe/London",
      conditions: { night: { localTime: { from: "22:00", to: "06:00" } }, works: ["AND", ["$night", { dates: [{ from: "2026-11-23T22:00", to: "2026-11-24" }] }]] },
      exclude: [{ runways: ["05R", "23L"], unless: ["OR", [["NOT", ["$night"]], "$works"]] }],
      configurations: [
        { name: "LVP", when: { maxRvr: { runway: "23R", limit: 550 } }, mode: "fixed", runways: { departure: ["23R"], arrival: ["23R"] } },
        { name: "PREF 23R", when: { maxTailwind: 5 }, mode: "fixed", runways: { departure: ["23R"], arrival: ["23R"] } },
      ],
    },
  },
};

test("exclusions, named conditions, operators, dates and maxRvr are carried as written", () => {
  withEnvironment((envDir) => {
    write(envDir, JSON.stringify(combined));
    assert.deepEqual(JSON.parse(emitted(envDir)).runwayPreferences, combined);
  });
});

test("no runwayPreferences file gives no runwayPreferences key, so the server picks from the wind alone", () => {
  withEnvironment((envDir) => {
    const envelope = JSON.parse(emitted(envDir));
    assert.ok(!("runwayPreferences" in envelope));
    assert.equal(envelope.formatVersion, 1);
  });
});

const refused: [string, string, RegExp][] = [
  ["not JSON", "{ nope", /runwayPreferences\.json.*JSON/],
  ["no vacc", JSON.stringify({ airports: {} }), /vacc/],
  ["another vAcc", JSON.stringify({ ...document, vacc: "ebbu" }), /vacc.*"ebbu".*"egxx"/],
  ["no airports", JSON.stringify({ vacc: "egxx" }), /airports/],
  ["an unknown top-level key", JSON.stringify({ vacc: "egxx", airports: {}, rules: {} }), /runwayPreferences\.json is refused: rules: not a key/],
  ["a lower-case airport", JSON.stringify({ vacc: "egxx", airports: { egll: { timezone: "Europe/London", configurations: [fixed] } } }), /airports\/egll/],
  ["an airport with no timezone", JSON.stringify({ vacc: "egxx", airports: { EGLL: { configurations: [fixed] } } }), /airports\/EGLL.*timezone/],
  ["an airport with no configurations", JSON.stringify({ vacc: "egxx", airports: { EGLL: { timezone: "Europe/London", configurations: [] } } }), /airports\/EGLL\/configurations/],
  ["an unknown condition", withConfiguration({ ...fixed, when: { maxGust: 30 } }), /configurations\/0\/when\/maxGust: not a condition/],
  ["a fixed configuration carrying an alternation", withConfiguration({ ...fixed, alternation }), /configurations\/0\/alternation: not allowed/],
  ["a fixed configuration with no runways", withConfiguration({ name: "EAST", mode: "fixed" }), /configurations\/0.*runways/],
  ["an alternating configuration carrying runways", withConfiguration({ name: "WEST", mode: "alternates", alternation, runways: fixed.runways }), /configurations\/0\/runways: not allowed/],
  ["an alternating configuration with no alternation", withConfiguration({ name: "WEST", mode: "alternates" }), /configurations\/0.*alternation/],
  ["a mode that does not exist", withConfiguration({ ...fixed, mode: "rotates" }), /configurations\/0\/mode/],
  ["an alternation of one phase", withConfiguration({ name: "WEST", mode: "alternates", alternation: { ...alternation, phases: [alternation.phases[0]] } }), /alternation\/phases/],
  ["a period under a day", withConfiguration({ name: "WEST", mode: "alternates", alternation: { ...alternation, periodDays: 0 } }), /alternation\/periodDays/],
  ["an epoch not YYYY-MM-DD", withConfiguration({ name: "WEST", mode: "alternates", alternation: { ...alternation, epoch: "2026-1-5" } }), /alternation\/epoch/],
  ["a changeAt not HH:MM", withConfiguration({ name: "WEST", mode: "alternates", alternation: { ...alternation, changeAt: "6:00" } }), /alternation\/changeAt/],
  ["a runway set with no runway", withConfiguration({ ...fixed, runways: { departure: [], arrival: [] } }), /configurations\/0\/runways/],
  ["a runway set with one side missing", withConfiguration({ ...fixed, runways: { departure: ["09R"] } }), /configurations\/0\/runways.*arrival/],
  ["a designator over 36", withConfiguration({ ...fixed, runways: { departure: ["37"], arrival: ["09L"] } }), /runways\/departure\/0/],
  ["a designator with an unknown suffix", withConfiguration({ ...fixed, runways: { departure: ["09X"], arrival: ["09L"] } }), /runways\/departure\/0/],
  ["a repeated runway on one side", withConfiguration({ ...fixed, runways: { departure: ["09R", "09R"], arrival: ["09L"] } }), /runways\/departure/],
  ["an empty name", withConfiguration({ ...fixed, name: "" }), /configurations\/0\/name/],
  ["a name over 24 characters", withConfiguration({ ...fixed, name: "A".repeat(25) }), /configurations\/0\/name/],
  ["a local time not HH:MM", withConfiguration({ ...fixed, when: { localTime: { from: "24:00", to: "06:00" } } }), /when\/localTime\/from/],
  ["a local time with no end", withConfiguration({ ...fixed, when: { localTime: { from: "23:00" } } }), /when\/localTime.*to/],
  ["a day not mon to sun", withConfiguration({ ...fixed, when: { days: ["monday"] } }), /when\/days\/0/],
  ["a repeated day", withConfiguration({ ...fixed, when: { days: ["mon", "mon"] } }), /when\/days/],
  ["no days", withConfiguration({ ...fixed, when: { days: [] } }), /when\/days/],
  ["a negative wind limit", withConfiguration({ ...fixed, when: { maxTailwind: -1 } }), /when\/maxTailwind/],
  ["a fractional wind limit", withConfiguration({ ...fixed, when: { maxCrosswind: 12.5 } }), /when\/maxCrosswind/],
  ["an airport with neither configurations nor exclusions", JSON.stringify({ vacc: "egxx", airports: { EGKK: { timezone: "Europe/London" } } }), /airports\/EGKK: names neither configurations nor exclude/],
  ["an unknown condition inside an operator", withConfiguration({ ...fixed, when: ["AND", [{ maxVisibility: 550 }, ["NOT", [{ maxGust: 30 }]]]] }), /configurations\/0\/when\/1\/1\/1\/0\/maxGust: not a condition/],
  ["an unknown operator", withConfiguration({ ...fixed, when: ["XOR", [{ maxVisibility: 550 }]] }), /configurations\/0\/when\/0: "XOR" is not AND, OR or NOT/],
  ["an operator over no condition", withConfiguration({ ...fixed, when: ["OR", []] }), /configurations\/0\/when\/1: lists no condition/],
  ["NOT over one condition rather than a list", withConfiguration({ ...fixed, when: ["NOT", { maxVisibility: 550 }] }), /configurations\/0\/when\/1: not a list: an operator takes \[operator, \[conditions\]\]/],
  ["an empty condition", withConfiguration({ ...fixed, when: {} }), /configurations\/0\/when: names no condition/],
  ["a number inside an operator", withConfiguration({ ...fixed, when: ["AND", [5]] }), /^(?!.*configurations\/0\/when: ).*configurations\/0\/when\/1\/0: not a condition: an object/],
  ["a condition that is a number", withConfiguration({ ...fixed, when: 5 }), /configurations\/0\/when: not a condition: an object of conditions, a "\$name" or \[operator, \[conditions\]\]/],
  ["a condition name out of its pattern", withConfiguration({ ...fixed, when: "$Night" }), /configurations\/0\/when: "\$Night" is not a \$name/],
  ["a named condition out of its pattern", JSON.stringify({ vacc: "egxx", airports: { EGLL: { timezone: "Europe/London", conditions: { Night: { maxVisibility: 1 } }, configurations: [fixed] } } }), /airports\/EGLL\/conditions\/Night: not a key that may be set here/],
  ["an exclusion with no runway", JSON.stringify({ vacc: "egxx", airports: { EGKK: { timezone: "Europe/London", exclude: [{ runways: [] }] } } }), /airports\/EGKK\/exclude\/0\/runways/],
  ["an unknown condition under unless", JSON.stringify({ vacc: "egxx", airports: { EGKK: { timezone: "Europe/London", exclude: [{ runways: ["08L"], unless: { works: true } }] } } }), /airports\/EGKK\/exclude\/0\/unless\/works: not a condition/],
  ["a dates end not YYYY-MM-DD", withConfiguration({ ...fixed, when: { dates: [{ from: "16 Nov 2026", to: "2026-11-21" }] } }), /when\/dates\/0\/from/],
  ["a fractional RVR limit", withConfiguration({ ...fixed, when: { maxRvr: { runway: "27L", limit: 550.5 } } }), /when\/maxRvr\/limit/],
];

// Under a condition's oneOf, the branches the value is not the type of restate nothing the author can act on.
const branchNoise = /must be (string|array|object)|oneOf|must match exactly one schema/;

for (const [name, text, reason] of refused) {
  test(`a runwayPreferences file with ${name} stops the dataset with the reason and writes nothing`, () => {
    withEnvironment((envDir) => {
      write(envDir, text);
      assert.throws(() => emitServerDataset(envDir, atc, nse), reason);
      assert.doesNotMatch(refusedRunwayPreferences(envDir) ?? "", branchNoise);
      assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
    });
  });
}

test("refusedRunwayPreferences gives the reason for each refused file and nothing for a read one or none", () => {
  withEnvironment((envDir) => {
    assert.equal(refusedRunwayPreferences(envDir), undefined);
    write(envDir, JSON.stringify(document));
    assert.equal(refusedRunwayPreferences(envDir), undefined);
    for (const [, text, reason] of refused) {
      write(envDir, text);
      assert.match(refusedRunwayPreferences(envDir) ?? "", reason);
    }
    assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
  });
});

test("a refused runwayPreferences file fails the convert's dataset step with exit code 1 and the reason", () => {
  withEnvironment((envDir) => {
    const previousExitCode = process.exitCode;
    const failed: string[] = [];
    try {
      write(envDir, withConfiguration({ ...fixed, when: { maxGust: 30 } }));
      const spinner = { succeed: () => undefined, fail: (text?: string) => void failed.push(text ?? "") };
      assert.equal(runServerDatasetStep(envDir, atc, nse, spinner), false);
      assert.equal(process.exitCode, 1);
      assert.match(failed[0], /when\/maxGust/);
    } finally {
      process.exitCode = previousExitCode;
    }
  });
});

// @schemas and @sectorsrc are absent in CI, where these skip.
const schemasCopy = siblingFile("schemas", "datasets", "runway-preferences.schema.json");

function findSectorSource(): string {
  const fromEnv = process.env.NEORADAR_SECTORSRC_DIR;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (let dir = path.dirname(CLI_ROOT); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, "Packages"))) return path.join(dir, "Packages");
    if (path.dirname(dir) === dir) return "";
  }
}
const sectorSource = findSectorSource();
const ukRoot = sectorSource && path.join(sectorSource, "UK-Sector-File");
const ukWorkedFile = ukRoot && path.join(ukRoot, RUNWAY_PREFERENCES_FILENAME);
const ukManifest = ukRoot && path.join(ukRoot, "package", "manifest.json");
const haveUkWorkedFile = Boolean(ukWorkedFile && fs.existsSync(ukWorkedFile) && fs.existsSync(ukManifest));

test("the schema copy the convert checks against is @schemas' file", { skip: !schemasCopy }, () => {
  const vendored = path.join(CLI_ROOT, "src", "definitions", "runway-preferences.schema.json");
  assert.deepEqual(JSON.parse(fs.readFileSync(vendored, "utf-8")), JSON.parse(fs.readFileSync(schemasCopy, "utf-8")));
});

test("the UK sector file's runwayPreferences names the UK package's manifest namespace", { skip: !haveUkWorkedFile }, () => {
  const { namespace } = JSON.parse(fs.readFileSync(ukManifest, "utf-8")) as { namespace: string };
  withEnvironment((envDir) => {
    const text = fs.readFileSync(ukWorkedFile, "utf-8");
    write(envDir, text);
    const { $schema: _editorHint, ...served } = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual(JSON.parse(readRunwayPreferences(envDir, namespace) ?? "null"), served);
    assert.deepEqual(JSON.parse(emitted(envDir)).runwayPreferences, served);
  }, namespace);
});

const tree = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true, recursive: true }).map((e) => `${e.parentPath ?? ""}/${e.name}:${e.isFile() ? fs.readFileSync(path.join(e.parentPath, e.name), "utf-8") : ""}`).sort();

test("convert against a refused runwayPreferences file stops with exit code 1 and leaves the package untouched", { timeout: 20000 }, async () => {
  const envDir = environment();
  const previousExitCode = process.exitCode;
  const errors: string[] = [];
  const realError = console.error;
  try {
    write(envDir, withConfiguration({ ...fixed, when: { maxGust: 30 } }));
    const before = tree(path.join(envDir, "package"));
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    await convert(envDir, true);
    assert.equal(process.exitCode, 1);
    assert.match(errors.join("\n"), /when\/maxGust/);
    assert.deepEqual(tree(path.join(envDir, "package")), before);
    assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
  } finally {
    console.error = realError;
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});
