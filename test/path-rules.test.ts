import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { convert } from "../src/commands/convert";
import { emitServerDataset, PATH_RULES_FILENAME, refusedPathRules, runServerDatasetStep, ServerDatasetNse } from "../src/helper/server-dataset";
import { PATH_RULES_SCHEMA } from "../src/helper/path-rules";
import { ATCData } from "../src/definitions/package-atc-data";

const nse: ServerDatasetNse = { position: [], procedure: [], vor: [], ndb: [], fix: [], airport: [] };
const atc = {} as unknown as ATCData;

function environment(namespace = "egxx"): string {
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "neoradar-pathrules-"));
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

const write = (envDir: string, text: string): void => fs.writeFileSync(path.join(envDir, PATH_RULES_FILENAME), text);
const emitted = (envDir: string): string => fs.readFileSync(emitServerDataset(envDir, atc, nse), "utf-8");

const document = {
  vacc: "EGXX",
  description: "worked",
  rules: { levelBandFpm: 250, adoptRouteFraction: 0.5, monitorCheckMaxSeconds: 60 },
  airports: { EGLL: { finalApproachNm: 10 } },
  runways: { "EGLL/27L": { glidePathDeg: 3.2, approachPlatformFt: 2500 } },
};

test("a pathRules file beside the package is carried in the envelope under pathRules, as the server reads it", () => {
  withEnvironment((envDir) => {
    write(envDir, JSON.stringify({ $schema: PATH_RULES_SCHEMA, ...document }, null, 2));
    const raw = emitted(envDir);
    assert.ok(raw.includes(`"areaActivation":{},"pathRules":${JSON.stringify(document)},"atcData":`));
    assert.deepEqual(JSON.parse(raw).pathRules, document);
  });
});

test("a pathRules file with a whole number written 300.0 reaches the server as 300", () => {
  withEnvironment((envDir) => {
    write(envDir, `{"vacc":"egxx","rules":{"levelBandFpm":300.0}}`);
    assert.ok(emitted(envDir).includes(`"pathRules":{"vacc":"egxx","rules":{"levelBandFpm":300}}`));
  });
});

test("no pathRules file gives no pathRules key, so the vAcc keeps the server's defaults", () => {
  withEnvironment((envDir) => {
    assert.ok(!("pathRules" in JSON.parse(emitted(envDir))));
  });
});

test("the two no-usable-route rows a vAcc may set are carried, in range", () => {
  withEnvironment((envDir) => {
    const rows = { vacc: "egxx", rules: { meaningfulRouteMinNm: 12.5, localFlightHorizonMinutes: 7 } };
    write(envDir, JSON.stringify(rows));
    assert.deepEqual(JSON.parse(emitted(envDir)).pathRules, rows);
  });
});

test("the planned path's level grace, level floor and timing switch a vAcc may set are carried, the switch a boolean", () => {
  withEnvironment((envDir) => {
    const rows = { vacc: "egxx", rules: { monitorLevelGraceSeconds: 0, monitorLevelFloorFt: 1500, monitorRaisesTimingState: true } };
    write(envDir, JSON.stringify(rows));
    assert.deepEqual(JSON.parse(emitted(envDir)).pathRules, rows);
  });
});

const refused: [string, string, RegExp][] = [
  ["not JSON", "{ nope", /pathRules\.json.*JSON/],
  ["a row that does not exist", JSON.stringify({ vacc: "egxx", rules: { levelBand: 1 } }), /rules\/levelBand/],
  ["a global row", JSON.stringify({ vacc: "egxx", rules: { establishedHeadingDeg: 30 } }), /rules\/establishedHeadingDeg/],
  ["a vAcc row per airport", JSON.stringify({ vacc: "egxx", airports: { EGLL: { offRouteNm: 5 } } }), /airports\/EGLL\/offRouteNm/],
  ["a vAcc row per runway", JSON.stringify({ vacc: "egxx", runways: { "EGLL/27L": { levelBandFpm: 300 } } }), /runways\/EGLL\/27L\/levelBandFpm/],
  ["a value out of range", JSON.stringify({ vacc: "egxx", rules: { monitorCheckMaxSeconds: 61 } }), /rules\/monitorCheckMaxSeconds/],
  ["a fraction over one", JSON.stringify({ vacc: "egxx", rules: { adoptRouteFraction: 1.5 } }), /rules\/adoptRouteFraction/],
  ["a fraction where a whole number is wanted", JSON.stringify({ vacc: "egxx", rules: { levelBandFpm: 300.5 } }), /rules\/levelBandFpm/],
  ["a lower-case airport", JSON.stringify({ vacc: "egxx", airports: { egll: { finalApproachNm: 8 } } }), /airports/],
  ["a runway with no airport", JSON.stringify({ vacc: "egxx", runways: { "27L": { finalApproachNm: 8 } } }), /runways/],
  ["a zero meaningful route", JSON.stringify({ vacc: "egxx", rules: { meaningfulRouteMinNm: 0 } }), /rules\/meaningfulRouteMinNm/],
  ["a no-route row per airport", JSON.stringify({ vacc: "egxx", airports: { EGLL: { localFlightHorizonMinutes: 5 } } }), /airports\/EGLL\/localFlightHorizonMinutes/],
  ["a level grace over a minute", JSON.stringify({ vacc: "egxx", rules: { monitorLevelGraceSeconds: 61 } }), /rules\/monitorLevelGraceSeconds/],
  ["a negative level floor", JSON.stringify({ vacc: "egxx", rules: { monitorLevelFloorFt: -1 } }), /rules\/monitorLevelFloorFt/],
  ["a number for the timing switch", JSON.stringify({ vacc: "egxx", rules: { monitorRaisesTimingState: 1 } }), /rules\/monitorRaisesTimingState/],
  ["a timing switch per airport", JSON.stringify({ vacc: "egxx", airports: { EGLL: { monitorRaisesTimingState: true } } }), /airports\/EGLL\/monitorRaisesTimingState/],
  ["no vacc", JSON.stringify({ rules: {} }), /vacc/],
  ["another vAcc", JSON.stringify({ vacc: "ebbu", rules: {} }), /vacc.*"ebbu".*"egxx"/],
];

for (const [name, text, reason] of refused) {
  test(`a pathRules file with ${name} stops the dataset with the reason and writes nothing`, () => {
    withEnvironment((envDir) => {
      write(envDir, text);
      assert.throws(() => emitServerDataset(envDir, atc, nse), reason);
      assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
    });
  });
}

test("a refused pathRules file fails the convert's dataset step with exit code 1 and the reason", () => {
  withEnvironment((envDir) => {
    const previousExitCode = process.exitCode;
    const failed: string[] = [];
    try {
      write(envDir, JSON.stringify({ vacc: "egxx", rules: { levelBand: 1 } }));
      const spinner = { succeed: () => undefined, fail: (text?: string) => void failed.push(text ?? "") };
      assert.equal(runServerDatasetStep(envDir, atc, nse, spinner), false);
      assert.equal(process.exitCode, 1);
      assert.match(failed[0], /rules\/levelBand/);
    } finally {
      process.exitCode = previousExitCode;
    }
  });
});

// @schemas and @server are found as every repo finds a sibling: NEORADAR_<ID>_DIR, then an upward scan from this checkout trying
// the defaultSubpaths of neoradar.repos.json (so Go/Server in the main layout and a plain server beside a worktree). Absent in CI: skip then.
const cliRoot = path.resolve(__dirname, "..", "..");
const repoSubpaths = (id: string): string[] => {
  const repos = JSON.parse(fs.readFileSync(path.join(cliRoot, "neoradar.repos.json"), "utf-8")).repos as Record<string, { defaultSubpaths: string[] }>;
  return [...repos[`@${id}`].defaultSubpaths, id];
};
const resolveRepo = (id: string): string => {
  const fromEnv = process.env[`NEORADAR_${id.toUpperCase()}_DIR`];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (let dir = path.dirname(cliRoot); ; dir = path.dirname(dir)) {
    const found = repoSubpaths(id).map((sub) => path.join(dir, sub)).find(fs.existsSync);
    if (found) return found;
    if (path.dirname(dir) === dir) return "";
  }
};
const sibling = (id: string, ...parts: string[]): string => {
  const root = resolveRepo(id);
  const file = root && path.join(root, ...parts);
  return file && fs.existsSync(file) ? file : "";
};
const schemasCopy = sibling("schemas", "datasets", "path-rules.schema.json");
const serverWorkedExample = sibling("server", "internal", "pathrules", "testdata", "egxx-path-rules.json");

test("the schema copy the convert checks against is @schemas' file", { skip: !schemasCopy }, () => {
  const vendored = path.resolve(__dirname, "..", "..", "src", "definitions", "path-rules.schema.json");
  assert.deepEqual(JSON.parse(fs.readFileSync(vendored, "utf-8")), JSON.parse(fs.readFileSync(schemasCopy, "utf-8")));
});

test("the server's worked UK file passes the convert's check", { skip: !serverWorkedExample }, () => {
  withEnvironment((envDir) => {
    write(envDir, fs.readFileSync(serverWorkedExample, "utf-8"));
    assert.deepEqual(JSON.parse(emitted(envDir)).pathRules, JSON.parse(fs.readFileSync(serverWorkedExample, "utf-8")));
  });
});

test("refusedPathRules gives the reason for each refused file and nothing for a read one or none", () => {
  withEnvironment((envDir) => {
    assert.equal(refusedPathRules(envDir), undefined);
    write(envDir, JSON.stringify({ vacc: "egxx", rules: { levelBandFpm: 300 } }));
    assert.equal(refusedPathRules(envDir), undefined);
    for (const [, text, reason] of refused) {
      write(envDir, text);
      assert.match(refusedPathRules(envDir) ?? "", reason);
    }
    assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
  });
});

const tree = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true, recursive: true }).map((e) => `${e.parentPath ?? ""}/${e.name}:${e.isFile() ? fs.readFileSync(path.join(e.parentPath, e.name), "utf-8") : ""}`).sort();

test("convert against a refused pathRules file stops with exit code 1 and leaves the package untouched", { timeout: 20000 }, async () => {
  const envDir = environment();
  const previousExitCode = process.exitCode;
  const errors: string[] = [];
  const realError = console.error;
  try {
    write(envDir, JSON.stringify({ vacc: "egxx", rules: { levelBand: 1 } }));
    const before = tree(path.join(envDir, "package"));
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    await convert(envDir, true);
    assert.equal(process.exitCode, 1);
    assert.match(errors.join("\n"), /rules\/levelBand/);
    assert.deepEqual(tree(path.join(envDir, "package")), before);
    assert.ok(!fs.existsSync(path.join(envDir, "server-dataset.json")));
  } finally {
    console.error = realError;
    process.exitCode = previousExitCode;
    fs.rmSync(envDir, { recursive: true, force: true });
  }
});
