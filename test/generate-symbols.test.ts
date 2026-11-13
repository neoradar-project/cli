import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { defaultAtlasOutput } from "../src/commands/atlas-generator";

test("the default atlas output is beside the input folder, never inside it", () => {
  const input = path.resolve("some", "env", "symbols");

  const output = defaultAtlasOutput(input);

  assert.equal(output, path.resolve("some", "env", "symbols-atlas"));
  assert.ok(!output.startsWith(input + path.sep), "an output inside the input would be packed on the next run");
});
