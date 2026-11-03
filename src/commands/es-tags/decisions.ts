import fs from "fs";
import path from "path";

import { Answer, Decision, Decisions } from "./mapper";

export const DECISIONS_FORMAT = "neoradar-es-tags-decisions";
export const DECISIONS_FORMAT_VERSION = 1;

// One file serves every family of a vAcc: a key is a plugin's item or function id (or a level, type or
// option), so the same item is answered once wherever it sits. No file is no decisions.
export function readDecisions(file: string): Decisions {
  if (!fs.existsSync(file)) return {};
  let document: unknown;
  try {
    document = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    throw new Error(`${file} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const envelope = document as { format?: unknown; formatVersion?: unknown; decisions?: unknown };
  if (envelope.format !== DECISIONS_FORMAT || envelope.formatVersion !== DECISIONS_FORMAT_VERSION) {
    throw new Error(`${file} is not a ${DECISIONS_FORMAT} file of version ${DECISIONS_FORMAT_VERSION}`);
  }
  if (envelope.decisions === null || typeof envelope.decisions !== "object" || Array.isArray(envelope.decisions)) {
    throw new Error(`${file}: decisions is not an object`);
  }
  const decisions: Decisions = {};
  for (const [key, value] of Object.entries(envelope.decisions as Record<string, unknown>)) {
    decisions[key] = checkedDecision(file, key, value);
  }
  return decisions;
}

function checkedDecision(file: string, key: string, value: unknown): Decision {
  const decision = value as { name?: unknown; answer?: unknown };
  if (typeof decision?.name !== "string") throw new Error(`${file}: ${key} has no name`);
  const answer = decision.answer as Record<string, unknown> | undefined;
  const forms: [string, (v: unknown) => boolean][] = [
    ["use", (v) => Array.isArray(v) && v.length > 0 && v.every((item) => typeof (item as { itemName?: unknown })?.itemName === "string")],
    ["text", (v) => typeof v === "string"],
    ["action", (v) => typeof v === "string"],
    ["choice", (v) => typeof v === "string"],
    ["leaveOut", (v) => v === true],
  ];
  const keys = answer && typeof answer === "object" ? Object.keys(answer) : [];
  const form = forms.find(([name]) => keys.length === 1 && keys[0] === name);
  if (!form || !form[1](answer![form[0]])) {
    throw new Error(`${file}: ${key} has no answer of the form use, text, action, choice or leaveOut`);
  }
  return { name: decision.name, answer: answer as unknown as Answer };
}

export function writeDecisions(file: string, decisions: Decisions): void {
  const sorted: Decisions = {};
  for (const key of Object.keys(decisions).sort()) sorted[key] = decisions[key];
  const document = { format: DECISIONS_FORMAT, formatVersion: DECISIONS_FORMAT_VERSION, decisions: sorted };
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`);
}
