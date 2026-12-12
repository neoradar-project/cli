"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.VACC_ID_PATTERN = exports.DEFAULT_PUSH_DATASET_PATH = exports.STAFF_TOKEN_ENV = void 0;
exports.describeFailure = describeFailure;
exports.serverBaseUrl = serverBaseUrl;
exports.pushDataset = pushDataset;
exports.pushDatasetCommand = pushDatasetCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const readline_1 = __importDefault(require("readline"));
const server_dataset_1 = require("../helper/server-dataset");
exports.STAFF_TOKEN_ENV = "NEORADAR_STAFF_TOKEN";
exports.DEFAULT_PUSH_DATASET_PATH = `./${server_dataset_1.SERVER_DATASET_FILENAME}`;
const REVIEW_ITEMS_PER_COLLECTION = 10;
// A vAcc id as the server accepts it (@server internal/panel/http_vacc_admin.go): it is the wire namespace, so it is sent exactly as typed.
exports.VACC_ID_PATTERN = /^[a-z][a-z0-9]{1,7}$/;
class Session {
    options;
    io;
    token;
    baseUrl;
    constructor(options, io, token, baseUrl) {
        this.options = options;
        this.io = io;
        this.token = token;
        this.baseUrl = baseUrl;
    }
    out(text) {
        this.io.stdout.write(this.redact(text) + "\n");
    }
    err(text) {
        this.io.stderr.write(this.redact(text) + "\n");
    }
    redact(text) {
        return text.split(this.token).join("<redacted>");
    }
    get reviewCommand() {
        return `neoradar-cli push-dataset --review --vacc ${this.options.vacc} --server ${this.options.server}`;
    }
    async request(method, route, body, contentType) {
        const headers = { Authorization: `Bearer ${this.token}`, Accept: "application/json" };
        if (contentType)
            headers["Content-Type"] = contentType;
        let response;
        let text;
        try {
            response = await this.io.fetch(`${this.baseUrl}/v1/${encodeURIComponent(this.options.vacc)}/admin/datasets/${route}`, { method, headers, body });
            text = await response.text();
        }
        catch (error) {
            return { kind: "unreached", cause: describeFailure(error) };
        }
        let parsed = undefined;
        if (text.trim() !== "") {
            try {
                parsed = JSON.parse(text);
            }
            catch {
                parsed = undefined;
            }
        }
        if (response.ok)
            return { kind: "answered", status: response.status, body: parsed };
        const errorBody = (parsed ?? {});
        return {
            kind: "refused",
            status: response.status,
            code: typeof errorBody.code === "string" ? errorBody.code : "(none)",
            message: typeof errorBody.error === "string" ? errorBody.error : text.trim().slice(0, 500) || response.statusText,
            retryAfter: response.headers.get("retry-after"),
        };
    }
    reportFailure(step, answer) {
        const vacc = this.options.vacc;
        if (answer.kind === "unreached") {
            this.err(`The ${step} request failed before the server answered: ${answer.cause}.`);
            if (step === "stage")
                this.err(`The stage may or may not have landed. See what is staged with: ${this.reviewCommand}`);
            if (step === "publish")
                this.err(`The publish may or may not have landed; a published dataset is no longer staged. Check with: ${this.reviewCommand}`);
            return;
        }
        this.err(`The server refused the ${step}: HTTP ${answer.status}, code ${answer.code}: ${answer.message}`);
        switch (answer.status) {
            case 401:
            case 403:
                this.err(`Cause: the token is missing, revoked, or not for ${vacc}; check ${exports.STAFF_TOKEN_ENV}.`);
                break;
            case 404:
                this.err(answer.code === "not_found" && step !== "stage" && step !== "publish"
                    ? `Cause: nothing is staged for ${vacc}.`
                    : `Cause: the server does not serve ${vacc}, or has no staff dataset routes.`);
                break;
            case 409:
                if (step === "publish")
                    this.err(`The staged dataset was replaced or the published head moved since this review. Review it again with: ${this.reviewCommand}`);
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
function describeFailure(error) {
    if (error instanceof Error) {
        const cause = error.cause;
        return cause instanceof Error ? `${error.message} (${cause.message})` : error.message;
    }
    return String(error);
}
function isStagedView(value) {
    const view = value;
    return (typeof view === "object" &&
        view !== null &&
        typeof view.stagedId === "string" &&
        view.stagedId !== "" &&
        typeof view.baseConfigVersion === "string" &&
        view.baseConfigVersion !== "" &&
        typeof view.diff === "object" &&
        view.diff !== null &&
        typeof view.collections === "object" &&
        view.collections !== null &&
        Array.isArray(view.warnings));
}
function printReview(session, vacc, view) {
    const meta = view.meta ?? {};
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
        for (const item of shown)
            session.out(`    ${itemMark(item.kind)} ${item.key}${item.detail ? `: ${item.detail}` : ""}`);
        const hidden = diff.added + diff.removed + diff.changed - shown.length;
        if (hidden > 0)
            session.out(`    ... and ${hidden} more`);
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
    }
    else {
        session.out(`Warnings (${view.warnings.length}):`);
        for (const warning of view.warnings)
            session.out(`  - ${warning}`);
    }
    session.out("");
}
function itemMark(kind) {
    if (kind === "added")
        return "+";
    if (kind === "removed")
        return "-";
    return "~";
}
// The first line typed, or "" when the input ends first.
async function readAnswer(stdin) {
    const lines = readline_1.default.createInterface({ input: stdin, terminal: false });
    try {
        for await (const line of lines)
            return line.trim();
        return "";
    }
    finally {
        lines.close();
    }
}
function serverBaseUrl(server) {
    try {
        const url = new URL(server);
        if (url.protocol !== "http:" && url.protocol !== "https:")
            return undefined;
        return url.toString().replace(/\/+$/, "");
    }
    catch {
        return undefined;
    }
}
// Stages the artifact (or reads what is staged), prints its review, and publishes it once the vAcc id is typed. Returns the exit code.
async function pushDataset(options, io) {
    if (!exports.VACC_ID_PATTERN.test(options.vacc)) {
        io.stderr.write(`--vacc ${JSON.stringify(options.vacc)} is not a vAcc id: use the lower-case id the server serves, 2 to 8 characters, a letter then letters or digits. Nothing was read or sent.
`);
        return 1;
    }
    const token = io.env[exports.STAFF_TOKEN_ENV]?.trim() ?? "";
    if (token === "") {
        io.stderr.write(`${exports.STAFF_TOKEN_ENV} is not set; export the staff token for ${options.vacc} in it and run again. Nothing was read or sent.\n`);
        return 1;
    }
    const plain = new Session(options, io, token, "");
    try {
        return await runSession(options, io, token, plain);
    }
    catch (error) {
        plain.err(`push-dataset failed: ${describeFailure(error)}`);
        return 1;
    }
}
async function runSession(options, io, token, plain) {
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
    let answer;
    if (options.review) {
        answer = await session.request("GET", "staged");
    }
    else {
        const artifactPath = path_1.default.resolve(options.path);
        let raw;
        try {
            (0, server_dataset_1.refuseOversizedServerDataset)(fs_1.default.statSync(artifactPath).size);
            raw = fs_1.default.readFileSync(artifactPath);
            const envelope = (0, server_dataset_1.preflightServerDataset)(raw, vacc);
            session.out(`Staging ${artifactPath} (package ${envelope.packageVersion}, ${envelope.generator}) for ${vacc} on ${baseUrl}`);
        }
        catch (error) {
            if (error instanceof server_dataset_1.ServerDatasetRefusal) {
                session.err(`Refused before upload (${error.key}): ${error.message}`);
            }
            else {
                session.err(`Cannot read ${artifactPath}: ${describeFailure(error)}`);
            }
            return 1;
        }
        answer = await session.request("POST", "stage", new Uint8Array(raw), "application/json");
    }
    const step = options.review ? "review" : "stage";
    if (answer.kind !== "answered") {
        session.reportFailure(step, answer);
        return 1;
    }
    const view = answer.body?.staged;
    if (!isStagedView(view)) {
        session.err(`The server answered the ${step} with HTTP ${answer.status} but no staged view (stagedId, baseConfigVersion, diff); nothing was published.`);
        return 1;
    }
    printReview(session, vacc, view);
    if (options.stageOnly) {
        session.out(`Left staged (stagedId ${view.stagedId}). A reviewer, with their own token in ${exports.STAFF_TOKEN_ENV}, reviews and publishes it with:`);
        session.out(`  ${session.reviewCommand}`);
        session.out("or in the hub's datasets page.");
        return 0;
    }
    io.stdout.write(`Type the vAcc id (${vacc}) to publish this dataset; anything else leaves it staged: `);
    const typed = await readAnswer(io.stdin);
    if (!io.stdin.isTTY)
        io.stdout.write("\n");
    if (typed !== vacc) {
        session.err(`Not published: the dataset was left staged (stagedId ${view.stagedId}). Review it again with: ${session.reviewCommand}`);
        return 1;
    }
    const publishBody = { stagedId: view.stagedId, baseConfigVersion: view.baseConfigVersion };
    const published = await session.request("POST", "publish", JSON.stringify(publishBody), "application/json");
    if (published.kind !== "answered") {
        session.reportFailure("publish", published);
        return 1;
    }
    const version = published.body?.version;
    if (typeof version !== "number") {
        session.err(`The server answered the publish with HTTP ${published.status} but no version; check what is published in the hub.`);
        return 1;
    }
    session.out(`Published ${vacc} configVersion ${version}.`);
    return 0;
}
async function pushDatasetCommand(artifactPath, options) {
    process.exitCode = await pushDataset({ ...options, path: artifactPath }, { env: process.env, stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, fetch: globalThis.fetch });
}
//# sourceMappingURL=push-dataset.js.map