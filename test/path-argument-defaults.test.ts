import test from "node:test";
import assert from "node:assert/strict";

import { buildProgram, PathCommandRunners } from "../src/program";

interface Call {
  runner: keyof PathCommandRunners;
  packagePath: string;
}

function runWithoutPath(args: string[]): Call[] {
  const calls: Call[] = [];
  const record =
    (runner: keyof PathCommandRunners) =>
    (packagePath: string): void => {
      calls.push({ runner, packagePath });
    };
  const runners: PathCommandRunners = {
    convert: record("convert"),
    convertSingleSCT: record("convertSingleSCT"),
    convertTopsky: record("convertTopsky"),
    importUkcp: record("importUkcp"),
    importTopSkyAltimetry: record("importTopSkyAltimetry"),
    index: record("index"),
    distribute: record("distribute"),
    migrateLabels: record("migrateLabels"),
  };
  const program = buildProgram(runners);
  program.exitOverride();
  program.commands.forEach((command) => command.exitOverride());
  program.parse(["node", "neoradar-cli", ...args]);
  return calls;
}

const COMMANDS: { name: string; args: string[]; runner: keyof PathCommandRunners }[] = [
  { name: "convert", args: [], runner: "convert" },
  { name: "topsky-convert", args: [], runner: "convertTopsky" },
  { name: "import-ukcp", args: ["--dependencies", "deps", "--api", "api"], runner: "importUkcp" },
  { name: "import-topsky-altimetry", args: [], runner: "importTopSkyAltimetry" },
  { name: "index", args: [], runner: "index" },
  { name: "distribute", args: [], runner: "distribute" },
  { name: "migrate-labels", args: [], runner: "migrateLabels" },
];

for (const { name, args, runner } of COMMANDS) {
  test(`${name} without a path runs on the current directory`, () => {
    const calls = runWithoutPath([name, ...args]);

    assert.deepEqual(calls, [{ runner, packagePath: process.cwd() }]);
  });

  test(`${name} with a path runs on that path`, () => {
    const calls = runWithoutPath([name, "some/where", ...args]);

    assert.deepEqual(calls, [{ runner, packagePath: "some/where" }]);
  });
}
