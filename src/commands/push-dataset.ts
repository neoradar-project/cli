import fs from "fs";
import path from "path";
import readline from "readline";
import { preflightServerDataset, refuseOversizedServerDataset, ServerDatasetRefusal, SERVER_DATASET_FILENAME } from "../helper/server-dataset";

export const STAFF_TOKEN_ENV = "NEORADAR_STAFF_TOKEN";
export const DEFAULT_PUSH_DATASET_PATH = `./${SERVER_DATASET_FILENAME}`;

const REVIEW_ITEMS_PER_COLLECTION = 10;

// A vAcc id as the server accepts it (@server internal/panel/http_vacc_admin.go): it is the wire namespace, so it is sent exactly as typed.
export const VACC_ID_PATTERN = /^[a-z][a-z0-9]{1,7}$/;

export interface PushDatasetOptions {
  vacc: string;
  server: string;
  path: string;
  stageOnly?: boolean;
  review?: boolean;
  discard?: boolean;
}

export interface PushDatasetIo {
  env: NodeJS.ProcessEnv;
  stdin: NodeJS.ReadableStream;
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
  fetch: typeof fetch;
}

// The staff dataset routes answer the panel's shapes: @server internal/vaccconfig/http_datasets.go.
interface DiffItem {
  key: string;
  kind: "added" | "removed" | "changed";
  detail?: string;
}

interface CollectionDiff {
  added: number;
  removed: number;
  changed: number;
  items: DiffItem[];
  truncated: boolean;
}

interface StagedMeta {
  namespace: string;
  packageVersion: string;
  generator: string;
  generatedAt: string;
}

interface StagedView {
  stagedId: string;
  baseConfigVersion: string;
  meta: StagedMeta;
  warnings: string[];
  createdAt: string;
  createdBy: string;
  collections: Record<string, number>;
  diff: Record<string, CollectionDiff>;
}

interface StagedResponse {
  staged: StagedView;
}

interface PublishRequest {
  stagedId: string;
  baseConfigVersion: string;
}

interface PublishResponse {
  version: number;
}

type Step = "stage" | "review" | "publish" | "discard";

type Answer = { kind: "answered"; status: number; body: unknown } | { kind: "refused"; status: number; code: string; message: string; retryAfter: string | null } | { kind: "unreached"; cause: string };

class Session {
  constructor(
    private readonly options: PushDatasetOptions,
    private readonly io: PushDatasetIo,
    private readonly token: string,
    private readonly baseUrl: string
  ) {}

  out(text: string): void {
    this.io.stdout.write(this.redact(text) + "\n");
  }

  err(text: string): void {
    this.io.stderr.write(this.redact(text) + "\n");
  }

  private redact(text: string): string {
    return text.split(this.token).join("<redacted>");
  }

  get reviewCommand(): string {
    return `neoradar-cli push-dataset --review --vacc ${this.options.vacc} --server ${this.options.server}`;
  }

  async request(method: string, route: string, body?: BodyInit, contentType?: string): Promise<Answer> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}`, Accept: "application/json" };
    if (contentType) headers["Content-Type"] = contentType;
    let response: Response;
    let text: string;
    try {
      response = await this.io.fetch(`${this.baseUrl}/v1/${encodeURIComponent(this.options.vacc)}/admin/datasets/${route}`, { method, headers, body });
      text = await response.text();
    } catch (error) {
      return { kind: "unreached", cause: describeFailure(error) };
    }

    let parsed: unknown = undefined;
    if (text.trim() !== "") {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }
    if (response.ok) return { kind: "answered", status: response.status, body: parsed };

    const errorBody = (parsed ?? {}) as { code?: unknown; error?: unknown };
    return {
      kind: "refused",
      status: response.status,
      code: typeof errorBody.code === "string" ? errorBody.code : "(none)",
      message: typeof errorBody.error === "string" ? errorBody.error : text.trim().slice(0, 500) || response.statusText,
      retryAfter: response.headers.get("retry-after"),
    };
  }

  reportFailure(step: Step, answer: Exclude<Answer, { kind: "answered" }>): void {
    const vacc = this.options.vacc;
    if (answer.kind === "unreached") {
      this.err(`The ${step} request failed before the server answered: ${answer.cause}.`);
      if (step === "stage") this.err(`The stage may or may not have landed. See what is staged with: ${this.reviewCommand}`);
      if (step === "publish") this.err(`The publish may or may not have landed; a published dataset is no longer staged. Check with: ${this.reviewCommand}`);
      return;
    }

    this.err(`The server refused the ${step}: HTTP ${answer.status}, code ${answer.code}: ${answer.message}`);
    switch (answer.status) {
      case 401:
      case 403:
        this.err(`Cause: the token is missing, revoked, or not for ${vacc}; check ${STAFF_TOKEN_ENV}.`);
        break;
      case 404:
        this.err(
          answer.code === "not_found" && step !== "stage" && step !== "publish"
            ? `Cause: nothing is staged for ${vacc}.`
            : `Cause: the server does not serve ${vacc}, or has no staff dataset routes.`
        );
        break;
      case 409:
        if (step === "publish") this.err(`The staged dataset was replaced or the published head moved since this review. Review it again with: ${this.reviewCommand}`);
        break;
      case 413:
        this.err("The artifact exceeds the server's 64 MB limit.");
        break;
      case 429:
        this.err(answer.retryAfter ? `Rate limited; Retry-After: ${answer.retryAfter} seconds.` : "Rate limited; a stage for this vAcc may already be running.");
        break;
    }
  }
}

export function describeFailure(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    return cause instanceof Error ? `${error.message} (${cause.message})` : error.message;
  }
  return String(error);
}

function isStagedView(value: unknown): value is StagedView {
  const view = value as Partial<StagedView> | undefined;
  return (
    typeof view === "object" &&
    view !== null &&
    typeof view.stagedId === "string" &&
    view.stagedId !== "" &&
    typeof view.baseConfigVersion === "string" &&
    view.baseConfigVersion !== "" &&
    typeof view.diff === "object" &&
    view.diff !== null &&
    typeof view.collections === "object" &&
    view.collections !== null &&
    Array.isArray(view.warnings)
  );
}

function printReview(session: Session, vacc: string, view: StagedView): void {
  const meta = view.meta ?? ({} as StagedMeta);
  session.out(`Staged dataset for ${vacc}`);
  session.out(`  stagedId         ${view.stagedId}`);
  session.out(`  package version  ${meta.packageVersion} (${meta.generator}, generated ${meta.generatedAt})`);
  session.out(`  staged by        ${view.createdBy} at ${view.createdAt}`);
  session.out(`  diffed against configVersion ${view.baseConfigVersion}`);

  const collectionNames = Object.keys(view.collections);
  const width = Math.max(...Object.keys(view.diff).map((name) => name.length), ...collectionNames.map((name) => name.length)) + 2;

  session.out("");
  session.out("Collections:");
  for (const name of collectionNames) {
    const diff = view.diff[name];
    if (!diff) {
      session.out(`  ${name.padEnd(width)}${view.collections[name]} staged: no diff from the server`);
      continue;
    }
    session.out(`  ${name.padEnd(width)}${view.collections[name]} staged: ${diff.added} added, ${diff.removed} removed, ${diff.changed} changed`);
    const items = diff.items ?? [];
    const shown = items.slice(0, REVIEW_ITEMS_PER_COLLECTION);
    for (const item of shown) session.out(`    ${itemMark(item.kind)} ${item.key}${item.detail ? `: ${item.detail}` : ""}`);
    const hidden = diff.added + diff.removed + diff.changed - shown.length;
    if (hidden > 0) session.out(`    ... and ${hidden} more`);
  }

  session.out("");
  session.out("Documents:");
  for (const name of Object.keys(view.diff).filter((key) => !(key in view.collections))) {
    const items = view.diff[name].items ?? [];
    const change = items.length === 0 ? "unchanged" : items.map((item) => `${item.key === name ? item.kind : `${item.key} ${item.kind}`}${item.detail ? `: ${item.detail}` : ""}`).join("; ");
    session.out(`  ${name.padEnd(width)}${change}`);
  }

  session.out("");
  if (view.warnings.length === 0) {
    session.out("Warnings: none");
  } else {
    session.out(`Warnings (${view.warnings.length}):`);
    for (const warning of view.warnings) session.out(`  - ${warning}`);
  }
  session.out("");
}

function itemMark(kind: string): string {
  if (kind === "added") return "+";
  if (kind === "removed") return "-";
  return "~";
}

// The first line typed, or "" when the input ends first.
async function readAnswer(stdin: NodeJS.ReadableStream): Promise<string> {
  const lines = readline.createInterface({ input: stdin, terminal: false });
  try {
    for await (const line of lines) return line.trim();
    return "";
  } finally {
    lines.close();
  }
}

export function serverBaseUrl(server: string): string | undefined {
  try {
    const url = new URL(server);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

// Stages the artifact (or reads what is staged), prints its review, and publishes it once the vAcc id is typed. Returns the exit code.
export async function pushDataset(options: PushDatasetOptions, io: PushDatasetIo): Promise<number> {
  if (!VACC_ID_PATTERN.test(options.vacc)) {
    io.stderr.write(`--vacc ${JSON.stringify(options.vacc)} is not a vAcc id: use the lower-case id the server serves, 2 to 8 characters, a letter then letters or digits. Nothing was read or sent.
`);
    return 1;
  }
  const token = io.env[STAFF_TOKEN_ENV]?.trim() ?? "";
  if (token === "") {
    io.stderr.write(`${STAFF_TOKEN_ENV} is not set; export the staff token for ${options.vacc} in it and run again. Nothing was read or sent.\n`);
    return 1;
  }
  const plain = new Session(options, io, token, "");
  try {
    return await runSession(options, io, token, plain);
  } catch (error) {
    plain.err(`push-dataset failed: ${describeFailure(error)}`);
    return 1;
  }
}

async function runSession(options: PushDatasetOptions, io: PushDatasetIo, token: string, plain: Session): Promise<number> {
  const vacc = options.vacc;
  const baseUrl = serverBaseUrl(options.server);
  if (baseUrl === undefined) {
    plain.err(`--server ${JSON.stringify(options.server)} is not an http or https URL.`);
    return 1;
  }
  const modes = [options.stageOnly, options.review, options.discard].filter(Boolean).length;
  if (modes > 1) {
    plain.err("--stage-only, --review and --discard are exclusive; pass one of them at most.");
    return 1;
  }
  const session = new Session({ ...options, vacc }, io, token, baseUrl);

  if (options.discard) {
    const answer = await session.request("DELETE", "staged");
    if (answer.kind !== "answered") {
      session.reportFailure("discard", answer);
      return 1;
    }
    session.out(`Discarded the dataset staged for ${vacc}, if there was one.`);
    return 0;
  }

  let answer: Answer;
  if (options.review) {
    answer = await session.request("GET", "staged");
  } else {
    const artifactPath = path.resolve(options.path);
    let raw: Buffer;
    try {
      refuseOversizedServerDataset(fs.statSync(artifactPath).size);
      raw = fs.readFileSync(artifactPath);
      const envelope = preflightServerDataset(raw, vacc);
      session.out(`Staging ${artifactPath} (package ${envelope.packageVersion}, ${envelope.generator}) for ${vacc} on ${baseUrl}`);
    } catch (error) {
      if (error instanceof ServerDatasetRefusal) {
        session.err(`Refused before upload (${error.key}): ${error.message}`);
      } else {
        session.err(`Cannot read ${artifactPath}: ${describeFailure(error)}`);
      }
      return 1;
    }
    answer = await session.request("POST", "stage", new Uint8Array(raw), "application/json");
  }
  const step: Step = options.review ? "review" : "stage";
  if (answer.kind !== "answered") {
    session.reportFailure(step, answer);
    return 1;
  }
  const view = (answer.body as Partial<StagedResponse> | undefined)?.staged;
  if (!isStagedView(view)) {
    session.err(`The server answered the ${step} with HTTP ${answer.status} but no staged view (stagedId, baseConfigVersion, diff); nothing was published.`);
    return 1;
  }

  printReview(session, vacc, view);

  if (options.stageOnly) {
    session.out(`Left staged (stagedId ${view.stagedId}). A reviewer, with their own token in ${STAFF_TOKEN_ENV}, reviews and publishes it with:`);
    session.out(`  ${session.reviewCommand}`);
    session.out("or in the hub's datasets page.");
    return 0;
  }

  io.stdout.write(`Type the vAcc id (${vacc}) to publish this dataset; anything else leaves it staged: `);
  const typed = await readAnswer(io.stdin);
  if (!(io.stdin as { isTTY?: boolean }).isTTY) io.stdout.write("\n");
  if (typed !== vacc) {
    session.err(`Not published: the dataset was left staged (stagedId ${view.stagedId}). Review it again with: ${session.reviewCommand}`);
    return 1;
  }

  const publishBody: PublishRequest = { stagedId: view.stagedId, baseConfigVersion: view.baseConfigVersion };
  const published = await session.request("POST", "publish", JSON.stringify(publishBody), "application/json");
  if (published.kind !== "answered") {
    session.reportFailure("publish", published);
    return 1;
  }
  const version = (published.body as Partial<PublishResponse> | undefined)?.version;
  if (typeof version !== "number") {
    session.err(`The server answered the publish with HTTP ${published.status} but no version; check what is published in the hub.`);
    return 1;
  }
  session.out(`Published ${vacc} configVersion ${version}.`);
  return 0;
}

export async function pushDatasetCommand(artifactPath: string, options: { vacc: string; server: string; stageOnly?: boolean; review?: boolean; discard?: boolean }): Promise<void> {
  process.exitCode = await pushDataset(
    { ...options, path: artifactPath },
    { env: process.env, stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, fetch: globalThis.fetch }
  );
}
