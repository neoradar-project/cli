import fs from "fs";
import path from "path";
import Ajv from "ajv";
import type { ErrorObject } from "ajv";
import runwayPreferencesSchema from "../definitions/runway-preferences.schema.json";

export const RUNWAY_PREFERENCES_FILENAME = "runwayPreferences.json";
export const RUNWAY_PREFERENCES_SCHEMA =
  "https://raw.githubusercontent.com/neoradar-project/schemas/refs/heads/main/datasets/runway-preferences.schema.json";

const validate = new Ajv({ allErrors: true, strict: false }).compile(runwayPreferencesSchema);

// The mode's if/then and the runway set's anyOf branches restate the reason their own error gives.
const restatesAnother = (error: ErrorObject): boolean => error.keyword === "if" || error.schemaPath.includes("/anyOf/");

function reasonOf(error: ErrorObject): string {
  const where = error.instancePath.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~");
  if (error.keyword === "additionalProperties") {
    const key = String(error.params.additionalProperty);
    return `${where ? `${where}/` : ""}${key}: ${where.endsWith("/when") ? "not a condition" : "not a key that may be set here"}`;
  }
  if (error.keyword === "false schema") return `${where}: not allowed with this configuration's mode`;
  if (error.keyword === "anyOf") return `${where}: names no runway`;
  return `${where || "document"}: ${error.message}`;
}

// The vAcc's runwayPreferences document as the server reads it, or undefined when the package has none. A file
// that cannot be read, is not JSON, fails the schema or names another vAcc throws with the reason.
export function readRunwayPreferences(packageEnvironmentPath: string, namespace: string): string | undefined {
  const file = path.join(packageEnvironmentPath, RUNWAY_PREFERENCES_FILENAME);
  if (!fs.existsSync(file)) return undefined;

  let document: unknown;
  try {
    document = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    throw new Error(`${RUNWAY_PREFERENCES_FILENAME} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!validate(document)) {
    const reasons = (validate.errors ?? []).filter((error) => !restatesAnother(error)).map(reasonOf);
    throw new Error(`${RUNWAY_PREFERENCES_FILENAME} is refused: ${reasons.join("; ")}`);
  }

  // The server refuses unknown top-level keys, and the schema reference is only for the author's editor.
  const { $schema: _editorHint, ...served } = document as { $schema?: string; vacc: string };
  if (served.vacc.toLowerCase() !== namespace.toLowerCase()) {
    throw new Error(`${RUNWAY_PREFERENCES_FILENAME} is refused: vacc: "${served.vacc}" is not "${namespace}", the package manifest namespace`);
  }
  return JSON.stringify(served);
}
