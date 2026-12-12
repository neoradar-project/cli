"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProfilesDeltaTree = exports.OutsideProfilesError = void 0;
exports.guardProfilesPath = guardProfilesPath;
exports.diffFiles = diffFiles;
exports.changesOutsideProfiles = changesOutsideProfiles;
exports.buildProfilesManifest = buildProfilesManifest;
exports.distributeProfiles = distributeProfiles;
exports.distributeProfilesCommand = distributeProfilesCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const config_1 = require("../helper/config");
const checksum_1 = require("../helper/publish/checksum");
const cloudflare_1 = require("../helper/publish/cloudflare");
const file_scanner_1 = require("../helper/publish/file-scanner");
const publish_target_1 = require("../helper/publish/publish-target");
const release_call_1 = require("../helper/publish/release-call");
const s3_uploader_1 = require("../helper/publish/s3-uploader");
const profile_references_1 = require("../helper/profile-references");
const push_dataset_1 = require("./push-dataset");
const PROFILES_PREFIX = "profiles/";
class OutsideProfilesError extends Error {
}
exports.OutsideProfilesError = OutsideProfilesError;
// The manifest path of a file under profiles/, or a throw: nothing else may be written or deleted by a profiles-only release.
function guardProfilesPath(relativePath) {
    const normalised = (0, checksum_1.toManifestPath)(relativePath);
    const segments = normalised.split("/");
    if (!normalised.startsWith(PROFILES_PREFIX) || segments.length < 2 || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
        throw new OutsideProfilesError(`${relativePath} is not a file under profiles/; a profiles-only release never writes or deletes it`);
    }
    return normalised;
}
// The only way distribute-profiles touches the delta tree: every write and delete is guarded to profiles/.
class ProfilesDeltaTree {
    bucket;
    s3Path;
    cacheControl;
    constructor(bucket, s3Path, cacheControl) {
        this.bucket = bucket;
        this.s3Path = s3Path;
        this.cacheControl = cacheControl;
    }
    async write(relativePath, body) {
        const guarded = guardProfilesPath(relativePath);
        await this.bucket.put(this.keyOf(guarded), body, (0, s3_uploader_1.getContentType)(guarded), this.cacheControl);
    }
    async remove(relativePath) {
        const guarded = guardProfilesPath(relativePath);
        await this.bucket.delete(this.keyOf(guarded));
    }
    keyOf(guarded) {
        return [this.s3Path, "files", guarded].filter((part) => part !== "").join("/");
    }
}
exports.ProfilesDeltaTree = ProfilesDeltaTree;
// By path, "\" read as "/" on the published side, which manifests published from Windows carry.
function diffFiles(published, working) {
    const publishedByPath = new Map(published.map((file) => [(0, checksum_1.toManifestPath)(file.path), file]));
    const workingByPath = new Map(working.map((file) => [(0, checksum_1.toManifestPath)(file.path), file]));
    const difference = { added: [], changed: [], removed: [] };
    for (const [filePath, file] of workingByPath) {
        const before = publishedByPath.get(filePath);
        if (!before)
            difference.added.push({ ...file, path: filePath });
        else if (before.checksum !== file.checksum)
            difference.changed.push({ ...file, path: filePath });
    }
    for (const [filePath, file] of publishedByPath) {
        if (!workingByPath.has(filePath))
            difference.removed.push({ ...file, path: filePath });
    }
    for (const list of [difference.added, difference.changed, difference.removed])
        list.sort((a, b) => a.path.localeCompare(b.path));
    return difference;
}
const isProfilesFile = (file) => {
    try {
        guardProfilesPath(file.path);
        return true;
    }
    catch {
        return false;
    }
};
function changesOutsideProfiles(difference) {
    return [
        ...difference.added.filter((file) => !isProfilesFile(file)).map((file) => `added   ${file.path}`),
        ...difference.changed.filter((file) => !isProfilesFile(file)).map((file) => `changed ${file.path}`),
        ...difference.removed.filter((file) => !isProfilesFile(file)).map((file) => `removed ${file.path}`),
    ];
}
// The published manifest with only its profiles/ files, profilesRevision and updatedAt moved; every other key is kept as read.
function buildProfilesManifest(published, difference, now) {
    const changed = new Map(difference.changed.map((file) => [file.path, file]));
    const removed = new Set(difference.removed.map((file) => file.path));
    const files = published.packageInfo.files
        .filter((file) => !removed.has((0, checksum_1.toManifestPath)(file.path)))
        .map((file) => changed.get((0, checksum_1.toManifestPath)(file.path)) ?? file)
        .concat(difference.added);
    return {
        ...published,
        updatedAt: now.toISOString(),
        packageInfo: { ...published.packageInfo, profilesRevision: profilesRevisionOf(published) + 1, files },
    };
}
const profilesRevisionOf = (manifest) => manifest.packageInfo.profilesRevision ?? 0;
class Refusal extends Error {
}
async function readPublished(target, io, reporter) {
    const listUrl = `${target.baseUrl}/v1/vacc-packages`;
    let entries;
    try {
        const response = await io.fetch(listUrl, { headers: { Accept: "application/json" } });
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        const body = (await response.json());
        if (!Array.isArray(body?.vaccs))
            throw new Error("the answer has no vaccs list");
        entries = body.vaccs;
    }
    catch (error) {
        throw new Refusal(`Reading the vAcc package list at ${listUrl} failed: ${(0, push_dataset_1.describeFailure)(error)}. Nothing was uploaded.`);
    }
    const entry = entries.find((candidate) => candidate?.id === target.vacc);
    if (!entry || typeof entry.manifestUrl !== "string" || entry.manifestUrl === "") {
        throw new Refusal(`The server lists no manifest URL for ${target.vacc}, so there is no published package to build on. Set it in the hub, or publish the package with distribute first. Nothing was uploaded.`);
    }
    const url = entry.manifestUrl;
    reporter.out(`Reading the published manifest at ${url}`);
    let bytes;
    try {
        const response = await io.fetch(url, { headers: { "Cache-Control": "no-cache" } });
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        bytes = Buffer.from(await response.arrayBuffer());
    }
    catch (error) {
        throw new Refusal(`Reading the published manifest at ${url} failed: ${(0, push_dataset_1.describeFailure)(error)}. Nothing was uploaded.`);
    }
    let manifest;
    try {
        manifest = JSON.parse(bytes.toString("utf-8"));
    }
    catch (error) {
        throw new Refusal(`The published manifest at ${url} is not JSON (${(0, push_dataset_1.describeFailure)(error)}). Nothing was uploaded.`);
    }
    const info = manifest?.packageInfo;
    if (typeof info?.version !== "string" || typeof info.id !== "string" || !Array.isArray(info.files)) {
        throw new Refusal(`The published manifest at ${url} has no packageInfo id, version or files list; publish the package with distribute. Nothing was uploaded.`);
    }
    const revision = info.profilesRevision;
    if (revision !== undefined && !(typeof revision === "number" && Number.isInteger(revision) && revision >= 0)) {
        throw new Refusal(`The published manifest at ${url} has profilesRevision ${JSON.stringify(revision)}, which is not a whole number of 0 or more; publish the package with distribute. Nothing was uploaded.`);
    }
    return { url, bytes, manifest };
}
// Publishes the working copy's profiles/ changes over the published package of the same version. Returns the exit code.
async function distributeProfiles(packageEnvironmentPath, options, io) {
    const plain = new release_call_1.Reporter(io);
    const resolved = (0, release_call_1.resolveStaffTarget)(options, io.env);
    if (typeof resolved === "string") {
        plain.err(`${resolved} Nothing was read or uploaded.`);
        return 1;
    }
    const reporter = plain.withSecret(resolved.token);
    try {
        return await publishProfiles(packageEnvironmentPath, options, io, resolved, reporter);
    }
    catch (error) {
        reporter.err(error instanceof Refusal ? error.message : `distribute-profiles failed: ${(0, push_dataset_1.describeFailure)(error)}`);
        return 1;
    }
}
async function publishProfiles(packageEnvironmentPath, options, io, target, reporter) {
    const published = await readPublished(target, io, reporter);
    const publishedInfo = published.manifest.packageInfo;
    const retry = `neoradar-cli distribute-profiles ${packageEnvironmentPath} --release-only --vacc ${target.vacc} --server ${target.baseUrl}`;
    if (options.releaseOnly) {
        const revision = profilesRevisionOf(published.manifest);
        const request = {
            kind: revision === 0 ? "package" : "profiles",
            version: publishedInfo.version,
            profilesRevision: revision,
            manifestSha256: (0, release_call_1.sha256Hex)(published.bytes),
            ...(options.notes ? { notes: options.notes } : {}),
        };
        reporter.out(`Recording the ${request.kind} release ${request.version} revision ${revision} as published at ${published.url}; nothing is uploaded.`);
        return (0, release_call_1.reportReleaseAnswer)(reporter, request, await (0, release_call_1.postRelease)(target, request, io.fetch), retry);
    }
    const packageDir = path_1.default.join(packageEnvironmentPath, "package");
    const workingManifestPath = path_1.default.join(packageDir, "manifest.json");
    if (!fs_1.default.existsSync(workingManifestPath))
        throw new Refusal(`Manifest file not found at ${workingManifestPath}. Nothing was uploaded.`);
    const workingVersion = JSON.parse(fs_1.default.readFileSync(workingManifestPath, "utf-8")).version;
    if (workingVersion !== publishedInfo.version) {
        throw new Refusal(`The published package is version ${publishedInfo.version} and the working copy is version ${String(workingVersion)}. ` +
            `A profiles-only release builds on the published version: pull it, or publish the working copy with distribute. Nothing was uploaded.`);
    }
    const config = (0, config_1.parseConfig)(packageEnvironmentPath);
    if (!config?.publish)
        throw new Refusal(`config.json at ${packageEnvironmentPath} has no publish block. Nothing was uploaded.`);
    const publishConfig = config.publish;
    const configProblem = (0, publish_target_1.checkPublishConfig)(publishConfig);
    if (configProblem)
        throw new Refusal(`${configProblem}. Nothing was uploaded.`);
    try {
        (0, file_scanner_1.assertNoLicensedArtifacts)(packageDir, "distribute-profiles");
    }
    catch (error) {
        throw new Refusal((0, push_dataset_1.describeFailure)(error));
    }
    const working = await (0, file_scanner_1.processAllFiles)(packageDir, file_scanner_1.LICENSED_ARTIFACT_EXCLUDE_PATTERNS, true);
    const difference = diffFiles(publishedInfo.files, working);
    const outside = changesOutsideProfiles(difference);
    if (outside.length > 0) {
        throw new Refusal(`Files outside profiles/ differ from the published package ${publishedInfo.version}:\n${outside.map((line) => `  ${line}`).join("\n")}\n` +
            `A profiles-only release carries profiles/ alone; run distribute to publish a new package version. Nothing was uploaded.`);
    }
    const written = [...difference.added, ...difference.changed];
    const references = (0, profile_references_1.readPackageReferences)(packageDir);
    const problems = written
        .filter((file) => file.path.toLowerCase().endsWith(".stp"))
        .flatMap((file) => (0, profile_references_1.unknownProfileReferences)(file.path, fs_1.default.readFileSync(path_1.default.join(packageDir, file.path), "utf-8"), references));
    if (problems.length > 0) {
        const unreadable = references.unreadableLayers.length > 0 ? `\nLayer files the check could not read:\n${references.unreadableLayers.map((line) => `  ${line}`).join("\n")}` : "";
        throw new Refusal(`The profiles name what the published package ${publishedInfo.version} does not have:\n${problems.map((line) => `  ${line}`).join("\n")}${unreadable}\n` +
            `Fix the profiles, or publish the map or system change with distribute. Nothing was uploaded.`);
    }
    if (written.length === 0 && difference.removed.length === 0) {
        reporter.out(`Nothing changed under profiles/ since the published package ${publishedInfo.version} revision ${profilesRevisionOf(published.manifest)}. Nothing was uploaded and no release was recorded.`);
        return 0;
    }
    for (const file of difference.added)
        reporter.out(`  added   ${file.path}`);
    for (const file of difference.changed)
        reporter.out(`  changed ${file.path}`);
    for (const file of difference.removed)
        reporter.out(`  removed ${file.path}`);
    try {
        for (const file of [...written, ...difference.removed])
            guardProfilesPath(file.path);
    }
    catch (error) {
        throw new Refusal(`${(0, push_dataset_1.describeFailure)(error)}. Nothing was uploaded.`);
    }
    const location = (0, publish_target_1.publishLocation)(publishConfig, publishedInfo.id);
    if (`${location.baseUrl}/manifest.json` !== published.url) {
        throw new Refusal(`The server reads the manifest at ${published.url}, and config.json publishes to ${location.baseUrl}/manifest.json; ` +
            `fix publish.baseUrl or the vAcc's manifest URL in the hub. Nothing was uploaded.`);
    }
    reporter.out((0, publish_target_1.applyPublishCredentials)(publishConfig, io.env));
    const bucket = io.openBucket(publishConfig);
    const tree = new ProfilesDeltaTree(bucket, location.s3Path, publishConfig.cacheControl || s3_uploader_1.DEFAULT_CACHE_CONTROL);
    const done = [];
    try {
        for (const file of written) {
            await tree.write(file.path, fs_1.default.readFileSync(path_1.default.join(packageDir, file.path)));
            done.push(file.path);
        }
    }
    catch (error) {
        throw new Refusal(`Uploading the profiles failed: ${(0, push_dataset_1.describeFailure)(error)}. manifest.json was not changed, so clients still read revision ${profilesRevisionOf(published.manifest)}` +
            `${done.length > 0 ? `, though these delta files already changed: ${done.join(", ")}` : ""}. Run distribute-profiles again. No release was recorded.`);
    }
    const next = buildProfilesManifest(published.manifest, difference, io.now());
    const manifestBytes = Buffer.from(JSON.stringify(next, null, 2), "utf-8");
    const manifestKey = [location.s3Path, "manifest.json"].filter((part) => part !== "").join("/");
    try {
        await bucket.put(manifestKey, manifestBytes, "application/json", s3_uploader_1.DEFAULT_CACHE_CONTROL);
    }
    catch (error) {
        throw new Refusal(`Uploading manifest.json failed: ${(0, push_dataset_1.describeFailure)(error)}. The profiles/ delta files changed but the manifest still names revision ${profilesRevisionOf(published.manifest)}; ` +
            `run distribute-profiles again. No release was recorded.`);
    }
    reporter.out(`Uploaded ${written.length} profile file(s) and manifest.json at revision ${next.packageInfo.profilesRevision}.`);
    // Only once the manifest no longer names them, so a client reading the old manifest never meets a missing file.
    for (const file of difference.removed) {
        try {
            await tree.remove(file.path);
            reporter.out(`Removed ${file.path} from the delta files.`);
        }
        catch (error) {
            reporter.err(`Warning: deleting ${file.path} from the delta files failed: ${(0, push_dataset_1.describeFailure)(error)}. The manifest no longer names it, so no client reads it; delete it by hand.`);
        }
    }
    await purgeManifest(publishConfig, location.baseUrl, publishedInfo.deltaFilesBaseUrl, difference, io, reporter, next.packageInfo.profilesRevision, retry);
    const request = {
        kind: "profiles",
        version: publishedInfo.version,
        profilesRevision: next.packageInfo.profilesRevision,
        manifestSha256: (0, release_call_1.sha256Hex)(manifestBytes),
        ...(options.notes ? { notes: options.notes } : {}),
    };
    reporter.out(`Recording the profiles release ${request.version} revision ${request.profilesRevision} for ${target.vacc} on ${target.baseUrl}...`);
    return (0, release_call_1.reportReleaseAnswer)(reporter, request, await (0, release_call_1.postRelease)(target, request, io.fetch), retry);
}
// The manifest and every profiles/ file whose bytes moved, so a cached copy cannot outlive the release.
async function purgeManifest(publishConfig, baseUrl, deltaFilesBaseUrl, difference, io, reporter, revision, retry) {
    if (!publishConfig.cloudflare?.zoneId)
        return;
    const tokenEnv = publishConfig.cloudflare.envVariableApiToken || "CF_API_TOKEN";
    const apiToken = io.env[tokenEnv];
    if (!apiToken) {
        reporter.err(`Warning: Cloudflare cache purge skipped: environment variable ${tokenEnv} is not set; the server may read the old manifest.`);
        return;
    }
    const filesBase = deltaFilesBaseUrl || `${baseUrl}/files`;
    const urls = [`${baseUrl}/manifest.json`, ...[...difference.changed, ...difference.removed].map((file) => `${filesBase}/${file.path}`), ...(publishConfig.purgeUrls || [])];
    try {
        const purged = await io.purge({ zoneId: publishConfig.cloudflare.zoneId, apiToken, urls });
        reporter.out(`Purged Cloudflare cache for ${purged} URL(s).`);
    }
    catch (error) {
        throw new Refusal(`${(0, push_dataset_1.describeFailure)(error)}. manifest.json is uploaded at revision ${revision}, but the CDN may still serve the old copy, so no release was recorded. ` +
            `Purge ${baseUrl}/manifest.json, then record the release with: ${retry}`);
    }
}
async function distributeProfilesCommand(packageEnvironmentPath, options) {
    process.exitCode = await distributeProfiles(packageEnvironmentPath, options, {
        env: process.env,
        stdout: process.stdout,
        stderr: process.stderr,
        fetch: globalThis.fetch,
        openBucket: (publishConfig) => (0, s3_uploader_1.openS3Bucket)({
            region: publishConfig.region,
            bucket: publishConfig.bucketName,
            makePublic: publishConfig.makePublic !== false,
            provider: publishConfig.provider || "s3",
            endpoint: publishConfig.endpoint,
        }),
        purge: cloudflare_1.purgeCloudflareCache,
        now: () => new Date(),
    });
}
//# sourceMappingURL=distribute-profiles.js.map