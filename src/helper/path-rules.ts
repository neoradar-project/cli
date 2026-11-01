import fs from "fs";
import path from "path";
import Ajv from "ajv";
import type { ErrorObject } from "ajv";
import pathRulesSchema from "../definitions/path-rules.schema.json";

export const PATH_RULES_FILENAME = "pathRules.json";
export const PATH_RULES_SCHEMA =
  "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/path-rules.schema.json";

const validate = new Ajv({ allErrors: true, strict: false }).compile(pathRulesSchema);

function reasonOf(error: ErrorObject): string {
  const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
  if (error.keyword === "additionalProperties") {
    const key = String(error.params.additionalProperty);
    return `${where ? `${where}/` : ""}${key}: not a key that may be set here`;
  }
  return `${where || "document"}: ${error.message}`;
}

// The vAcc's pathRules document as the server reads it, or undefined when the package has none. A file
// that cannot be read, is not JSON, fails the schema or names another vAcc throws with the reason.
export function readPathRules(packageEnvironmentPath: string, namespace: string): string | undefined {
  const file = path.join(packageEnvironmentPath, PATH_RULES_FILENAME);
  if (!fs.existsSync(file)) return undefined;

  let document: unknown;
  try {
    document = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    throw new Error(`${PATH_RULES_FILENAME} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!validate(document)) {
    throw new Error(`${PATH_RULES_FILENAME} is refused: ${(validate.errors ?? []).map(reasonOf).join("; ")}`);
  }

  // The server refuses unknown top-level keys, and the schema reference is only for the author's editor.
  const { $schema: _editorHint, ...served } = document as { $schema?: string; vacc: string };
  if (served.vacc.toLowerCase() !== namespace.toLowerCase()) {
    throw new Error(`${PATH_RULES_FILENAME} is refused: vacc: "${served.vacc}" is not "${namespace}", the package manifest namespace`);
  }
  return JSON.stringify(served);
}
