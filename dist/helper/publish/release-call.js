"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Reporter = exports.MAX_RELEASE_NOTES_LENGTH = void 0;
exports.sha256Hex = sha256Hex;
exports.resolveStaffTarget = resolveStaffTarget;
exports.postRelease = postRelease;
exports.reportReleaseAnswer = reportReleaseAnswer;
const crypto_1 = __importDefault(require("crypto"));
const push_dataset_1 = require("../../commands/push-dataset");
exports.MAX_RELEASE_NOTES_LENGTH = 500;
// Every line printed once the staff token is known goes through here, so the token never reaches a terminal or a log.
class Reporter {
    io;
    secrets;
    constructor(io, secrets = []) {
        this.io = io;
        this.secrets = secrets;
    }
    withSecret(secret) {
        return new Reporter(this.io, [...this.secrets, secret]);
    }
    out(text) {
        this.io.stdout.write(this.redact(text) + "\n");
    }
    err(text) {
        this.io.stderr.write(this.redact(text) + "\n");
    }
    redact(text) {
        return this.secrets.filter((secret) => secret !== "").reduce((current, secret) => current.split(secret).join("<redacted>"), text);
    }
}
exports.Reporter = Reporter;
function sha256Hex(bytes) {
    return crypto_1.default.createHash("sha256").update(bytes).digest("hex");
}
// The vAcc, the server and the token a release call needs, or the sentence saying which is missing.
function resolveStaffTarget(options, env) {
    if (!options.vacc)
        return "--vacc is required to record the release; pass the lower-case vAcc id the server serves.";
    if (!push_dataset_1.VACC_ID_PATTERN.test(options.vacc)) {
        return `--vacc ${JSON.stringify(options.vacc)} is not a vAcc id: use the lower-case id the server serves, 2 to 8 characters, a letter then letters or digits.`;
    }
    if (!options.server)
        return "--server is required to record the release; pass the server's base URL.";
    const baseUrl = (0, push_dataset_1.serverBaseUrl)(options.server);
    if (baseUrl === undefined)
        return `--server ${JSON.stringify(options.server)} is not an http or https URL.`;
    if (options.notes !== undefined && options.notes.length > exports.MAX_RELEASE_NOTES_LENGTH) {
        return `--notes is ${options.notes.length} characters; the server keeps at most ${exports.MAX_RELEASE_NOTES_LENGTH}.`;
    }
    const token = env[push_dataset_1.STAFF_TOKEN_ENV]?.trim() ?? "";
    if (token === "")
        return `${push_dataset_1.STAFF_TOKEN_ENV} is not set; export the staff token for ${options.vacc} in it and run again.`;
    return { vacc: options.vacc, baseUrl, token };
}
async function postRelease(target, request, fetchImpl) {
    let response;
    let text;
    try {
        response = await fetchImpl(`${target.baseUrl}/v1/${encodeURIComponent(target.vacc)}/admin/package/releases`, {
            method: "POST",
            headers: { Authorization: `Bearer ${target.token}`, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify(request),
        });
        text = await response.text();
    }
    catch (error) {
        return { kind: "unreached", cause: (0, push_dataset_1.describeFailure)(error) };
    }
    let parsed = undefined;
    try {
        parsed = text.trim() === "" ? undefined : JSON.parse(text);
    }
    catch {
        parsed = undefined;
    }
    if (response.ok)
        return { kind: "recorded", status: response.status, release: asRecordedRelease(parsed) };
    const errorBody = (parsed ?? {});
    const code = typeof errorBody.code === "string" ? errorBody.code : "(none)";
    return {
        kind: "refused",
        status: response.status,
        code: typeof errorBody.reason === "string" && errorBody.reason !== "" ? `${code} (${errorBody.reason})` : code,
        message: typeof errorBody.error === "string" ? errorBody.error : text.trim().slice(0, 500) || response.statusText,
    };
}
function asRecordedRelease(body) {
    const release = body;
    if (typeof release !== "object" || release === null)
        return null;
    if (typeof release.version !== "string" || typeof release.profilesRevision !== "number")
        return null;
    return release;
}
// Prints the server's answer to a release call made after an upload; the exit code is 0 only when the
// server recorded the release (201) or already held it (200).
function reportReleaseAnswer(reporter, request, answer, retryCommand) {
    const claimed = `${request.kind} release ${request.version} revision ${request.profilesRevision}`;
    const notUndone = "The upload is not undone: the files and manifest.json stay published in the bucket.";
    if (answer.kind === "unreached") {
        reporter.err(`The release call failed before the server answered: ${answer.cause}. ${notUndone}`);
        reporter.err(`The release may or may not have been recorded. Run the release call again with: ${retryCommand}`);
        return 1;
    }
    if (answer.kind === "refused") {
        reporter.err(`The server refused the ${claimed}: HTTP ${answer.status}, code ${answer.code}: ${answer.message}`);
        reporter.err(notUndone);
        if (answer.status === 401 || answer.status === 403)
            reporter.err(`Cause: the token is missing, revoked, or not for this vAcc; check ${push_dataset_1.STAFF_TOKEN_ENV}.`);
        if (answer.status === 409)
            reporter.err(`Once the cause is fixed, run the release call again with: ${retryCommand}`);
        return 1;
    }
    const release = answer.release;
    const what = release ? `${release.kind} release ${release.version} revision ${release.profilesRevision}` : claimed;
    const by = release && release.releasedBy ? `, by ${release.releasedBy} at ${release.releasedAtUtc}` : "";
    const id = release && typeof release.id === "number" ? ` (release ${release.id})` : "";
    reporter.out(answer.status === 200 ? `The server already held this release: ${what}${id}${by}.` : `The server recorded the ${what}${id}${by}.`);
    return 0;
}
//# sourceMappingURL=release-call.js.map