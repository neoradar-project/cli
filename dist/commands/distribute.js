"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.distributeCommand = void 0;
exports.buildProviderManifest = buildProviderManifest;
const ora_1 = __importDefault(require("ora"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const zip_a_folder_1 = require("zip-a-folder");
const indexer_1 = require("./indexer");
const checksum_1 = require("../helper/publish/checksum");
const file_scanner_1 = require("../helper/publish//file-scanner");
const s3_uploader_1 = require("../helper/publish//s3-uploader");
const cloudflare_1 = require("../helper/publish/cloudflare");
const publish_target_1 = require("../helper/publish/publish-target");
const release_call_1 = require("../helper/publish/release-call");
const config_1 = require("../helper/config");
const path_safety_1 = require("../helper/path-safety");
const package_fonts_1 = require("../helper/package-fonts");
const defaultDistributeIo = () => ({
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
    fetch: globalThis.fetch,
    upload: s3_uploader_1.uploadToS3,
    purge: cloudflare_1.purgeCloudflareCache,
});
const distributeCommand = async (packageEnvironmentPath, newPackageName, newVersion, skipIndexing, publish, keepDeploy, release = {}, io = defaultDistributeIo()) => {
    const spinner = (0, ora_1.default)("Preparing package for distribution...").start();
    let staffTarget;
    if (publish) {
        const resolved = (0, release_call_1.resolveStaffTarget)(release, io.env);
        if (typeof resolved === "string") {
            spinner.fail(`${resolved} A publish records its release on the server; nothing was built or uploaded.`);
            process.exitCode = 1;
            return;
        }
        staffTarget = resolved;
    }
    else if (release.vacc || release.server || release.notes) {
        spinner.warn("--vacc, --server and --notes are read only with --publish; no release is recorded.");
    }
    const manifestPath = `${packageEnvironmentPath}/package/manifest.json`;
    if (!fs_1.default.existsSync(manifestPath)) {
        spinner.fail(`Manifest file not found at ${manifestPath}. Please ensure the package environment is set up correctly.`);
        process.exitCode = 1;
        return;
    }
    try {
        (0, file_scanner_1.assertNoLicensedArtifacts)(`${packageEnvironmentPath}/package`, "Distribution");
    }
    catch (error) {
        spinner.fail(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
        return;
    }
    try {
        (0, path_safety_1.assertSafeNamespace)(JSON.parse(fs_1.default.readFileSync(manifestPath, "utf-8")).namespace, "manifest.json namespace");
    }
    catch (error) {
        spinner.fail(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
        return;
    }
    try {
        if (!skipIndexing) {
            spinner.text = `Running the indexer...`;
            await (0, indexer_1.indexer)(packageEnvironmentPath, true);
            spinner.info(`Indexer completed successfully.`);
        }
        spinner.text = `Updating manifest general information...`;
        const manifest = JSON.parse(fs_1.default.readFileSync(manifestPath, "utf-8"));
        if (newPackageName) {
            manifest.name = newPackageName;
        }
        if (newVersion) {
            manifest.version = newVersion;
        }
        const newPackageID = newPackageName ? newPackageName.toLocaleUpperCase().replaceAll(" ", "_") + "_" + manifest.version : manifest.id;
        manifest.id = newPackageID;
        manifest.createdAt = new Date().toISOString();
        spinner.text = `Installing fonts in the manifest...`;
        const fontsPath = `${packageEnvironmentPath}/package/fonts`;
        if (fs_1.default.existsSync(fontsPath)) {
            const { loadable: fontFiles, ignored } = (0, package_fonts_1.splitFontFiles)(fs_1.default.readdirSync(fontsPath));
            if (ignored.length > 0) {
                spinner.warn(`Not listed in the manifest, the client loads only .ttf, .otf and .ttc fonts: ${ignored.join(", ")}`);
            }
            manifest.fonts = manifest.fonts || [];
            const unloadable = manifest.fonts.filter((f) => !(0, package_fonts_1.isClientFont)(f.src));
            if (unloadable.length > 0) {
                spinner.warn(`Manifest fonts the client cannot load, kept as written: ${unloadable.map((f) => `${f.alias} (${f.src})`).join(", ")}`);
            }
            let fontsAdded = 0;
            fontFiles.forEach((fontFile) => {
                const fontName = (0, package_fonts_1.fontAliasOf)(fontFile);
                if (!manifest.fonts.find((f) => f.alias === fontName)) {
                    manifest.fonts.push({ alias: fontName, src: `${fontFile}` });
                    fontsAdded++;
                }
            });
            if (fontsAdded > 0) {
                spinner.info(`Added ${fontsAdded} new fonts to the manifest.`);
            }
            else {
                spinner.info("No new fonts to add to the manifest.");
            }
        }
        else {
            spinner.warn(`Fonts directory not found at ${fontsPath}. Skipping font installation.`);
        }
        fs_1.default.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
        spinner.info(`Manifest updated with new package name: ${newPackageName || manifest.name}`);
        spinner.text = `Preparing package files...`;
        const tempPackagePath = `${packageEnvironmentPath}/temp_package`;
        if (fs_1.default.existsSync(tempPackagePath)) {
            fs_1.default.rmSync(tempPackagePath, { recursive: true, force: true });
        }
        fs_1.default.mkdirSync(tempPackagePath, { recursive: true });
        // Second line of defence behind the refusal above: a licensed database never reaches the zip.
        const packageFiles = fs_1.default.readdirSync(`${packageEnvironmentPath}/package`);
        packageFiles.forEach((file) => {
            const sourcePath = `${packageEnvironmentPath}/package/${file}`;
            const destPath = `${tempPackagePath}/${file}`;
            if ((0, file_scanner_1.isLicensedArtifact)(sourcePath))
                return;
            if (fs_1.default.lstatSync(sourcePath).isDirectory()) {
                fs_1.default.cpSync(sourcePath, destPath, { recursive: true, filter: (src) => !(0, file_scanner_1.isLicensedArtifact)(src) });
            }
            else {
                fs_1.default.copyFileSync(sourcePath, destPath);
            }
        });
        const filesToRemove = [".DS_Store", ".gitkeep"];
        spinner.text = `Cleaning up unnecessary files...`;
        let filesRemovedCounter = 0;
        const removeFilesRecursively = (dir) => {
            const files = fs_1.default.readdirSync(dir);
            files.forEach((file) => {
                const filePath = `${dir}/${file}`;
                if (fs_1.default.lstatSync(filePath).isDirectory()) {
                    removeFilesRecursively(filePath);
                }
                else if (filesToRemove.includes(file)) {
                    fs_1.default.unlinkSync(filePath);
                    spinner.info(`Removed file: ${filePath}`);
                    filesRemovedCounter++;
                }
            });
        };
        removeFilesRecursively(tempPackagePath);
        spinner.info(`Package files prepared for distribution. Removed ${filesRemovedCounter} unnecessary files.`);
        spinner.text = `Creating zip file for distribution...`;
        if (!fs_1.default.existsSync(tempPackagePath)) {
            spinner.fail(`Temporary package path does not exist: ${tempPackagePath}. Please ensure the package environment is set up correctly.`);
            process.exitCode = 1;
            return;
        }
        if (!fs_1.default.existsSync(`${packageEnvironmentPath}/dist`)) {
            fs_1.default.mkdirSync(`${packageEnvironmentPath}/dist`, { recursive: true });
            spinner.info(`Created dist directory at ${packageEnvironmentPath}/dist`);
        }
        const zipFilePath = `${packageEnvironmentPath}/dist/${newPackageID}.zip`;
        await (0, zip_a_folder_1.zip)(tempPackagePath, zipFilePath);
        fs_1.default.rmSync(tempPackagePath, { recursive: true, force: true });
        spinner.info(`Temporary package directory cleaned up: ${tempPackagePath}`);
        spinner.succeed(`Package prepared for distribution successfully! Zip file created at: ${zipFilePath}`);
        if (publish && staffTarget) {
            const exitCode = await handlePublishing(packageEnvironmentPath, newPackageID, manifest, zipFilePath, spinner, io, staffTarget, release.notes, keepDeploy);
            if (exitCode !== 0)
                process.exitCode = exitCode;
        }
    }
    catch (error) {
        spinner.fail(`Failed to prepare package for distribution: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        return;
    }
};
exports.distributeCommand = distributeCommand;
// Uploads the zip, the delta tree and the provider manifest, purges the CDN copy, then records the release. Returns the exit code.
async function handlePublishing(packageEnvironmentPath, packageId, manifest, zipFilePath, spinner, io, staffTarget, notes, keepDeploy) {
    spinner.text = "Reading publish configuration...";
    const config = (0, config_1.parseConfig)(`${packageEnvironmentPath}`);
    if (!config) {
        spinner.fail(`Configuration file not found or invalid at ${packageEnvironmentPath}/config.json. Please create a valid configuration file.`);
        return 1;
    }
    if (!config.publish) {
        spinner.fail("config.json has no publish block, so nothing was uploaded and no release was recorded.");
        return 1;
    }
    const publishConfig = config.publish;
    const configProblem = (0, publish_target_1.checkPublishConfig)(publishConfig);
    if (configProblem) {
        spinner.fail(configProblem);
        return 1;
    }
    const { provider, s3Path, baseUrl } = (0, publish_target_1.publishLocation)(publishConfig, packageId);
    spinner.info((0, publish_target_1.applyPublishCredentials)(publishConfig, io.env));
    spinner.text = "Setting up deployment structure...";
    const deployDir = path_1.default.join(packageEnvironmentPath, "deploy");
    const distDir = path_1.default.join(deployDir, "dist");
    const filesDir = path_1.default.join(deployDir, "files");
    if (fs_1.default.existsSync(deployDir)) {
        fs_1.default.rmSync(deployDir, { recursive: true, force: true });
    }
    fs_1.default.mkdirSync(distDir, { recursive: true });
    fs_1.default.mkdirSync(filesDir, { recursive: true });
    const deployZipPath = path_1.default.join(distDir, path_1.default.basename(zipFilePath));
    fs_1.default.copyFileSync(zipFilePath, deployZipPath);
    spinner.text = "Calculating package checksums...";
    const zipSize = fs_1.default.statSync(deployZipPath).size;
    const zipChecksum = await (0, checksum_1.calculateZipHash)(deployZipPath);
    spinner.text = "Processing package files for delta updates...";
    const packageDir = path_1.default.join(packageEnvironmentPath, "package");
    const packageFiles = await (0, file_scanner_1.processAllFiles)(packageDir, file_scanner_1.LICENSED_ARTIFACT_EXCLUDE_PATTERNS, true);
    for (const file of packageFiles) {
        const sourcePath = path_1.default.join(packageDir, file.path);
        const targetPath = path_1.default.join(filesDir, file.path);
        fs_1.default.mkdirSync(path_1.default.dirname(targetPath), { recursive: true });
        fs_1.default.copyFileSync(sourcePath, targetPath);
    }
    spinner.text = "Generating provider manifest...";
    const downloadUrl = publishConfig.downloadUrl || `${baseUrl}/dist/${path_1.default.basename(zipFilePath)}`;
    const providerManifest = buildProviderManifest(manifest, { downloadUrl, baseUrl, zipSize, zipChecksum, files: packageFiles, now: new Date() });
    const manifestOutputPath = path_1.default.join(deployDir, "manifest.json");
    const manifestBytes = Buffer.from(JSON.stringify(providerManifest, null, 2), "utf-8");
    fs_1.default.writeFileSync(manifestOutputPath, manifestBytes);
    spinner.info(`Provider manifest generated: ${manifestOutputPath}`);
    spinner.info(`Delta files set up in: ${filesDir}`);
    spinner.info(`Total files: ${packageFiles.length}`);
    spinner.text = provider === "r2" ? "Uploading to R2 (Cloudflare)..." : "Uploading to S3...";
    try {
        await io.upload(deployDir, {
            region: publishConfig.region,
            bucket: publishConfig.bucketName,
            path: s3Path,
            makePublic: publishConfig.makePublic !== false,
            provider,
            endpoint: publishConfig.endpoint,
            cacheControl: publishConfig.cacheControl,
        });
    }
    catch (error) {
        spinner.fail(`Failed to upload to ${provider === "r2" ? "R2" : "S3"}: ${error instanceof Error ? error.message : "Unknown error"}. No release was recorded.`);
        return 1;
    }
    spinner.succeed("Package published successfully!");
    spinner.info(`Package available at: ${baseUrl}`);
    spinner.info(`Manifest URL: ${baseUrl}/manifest.json`);
    spinner.info(`Download URL: ${downloadUrl}`);
    if (publishConfig.cloudflare?.zoneId) {
        const tokenEnv = publishConfig.cloudflare.envVariableApiToken || "CF_API_TOKEN";
        const apiToken = io.env[tokenEnv];
        if (!apiToken) {
            spinner.warn(`Cloudflare cache purge skipped: environment variable ${tokenEnv} is not set.`);
        }
        else {
            try {
                spinner.text = "Purging Cloudflare cache...";
                const purgeUrls = [`${baseUrl}/manifest.json`, downloadUrl, ...(publishConfig.purgeUrls || [])];
                const purged = await io.purge({
                    zoneId: publishConfig.cloudflare.zoneId,
                    apiToken,
                    urls: purgeUrls,
                });
                spinner.info(`Purged Cloudflare cache for ${purged} URL(s).`);
            }
            catch (error) {
                // The upload already succeeded; the server's release check says if the CDN still serves the old manifest.
                spinner.warn(`Cloudflare cache purge failed: ${error instanceof Error ? error.message : "Unknown error"}`);
            }
        }
    }
    const shouldKeepDeploy = keepDeploy || publishConfig.keepDeploy;
    if (shouldKeepDeploy) {
        spinner.info(`Deploy directory preserved at: ${deployDir}`);
    }
    else {
        fs_1.default.rmSync(deployDir, { recursive: true, force: true });
        spinner.info("Deploy directory cleaned up");
    }
    spinner.stop();
    const reporter = new release_call_1.Reporter(io, [staffTarget.token]);
    const request = {
        kind: "package",
        version: providerManifest.packageInfo.version,
        profilesRevision: 0,
        manifestSha256: (0, release_call_1.sha256Hex)(manifestBytes),
        ...(notes ? { notes } : {}),
    };
    reporter.out(`Recording the package release ${request.version} for ${staffTarget.vacc} on ${staffTarget.baseUrl}...`);
    const answer = await (0, release_call_1.postRelease)(staffTarget, request, io.fetch);
    const retry = `neoradar-cli distribute-profiles ${packageEnvironmentPath} --release-only --vacc ${staffTarget.vacc} --server ${staffTarget.baseUrl}`;
    return (0, release_call_1.reportReleaseAnswer)(reporter, request, answer, retry);
}
// A full package release: profilesRevision starts again at 0.
function buildProviderManifest(manifest, parts) {
    return {
        schemaVersion: "1.0.0",
        updatedAt: parts.now.toISOString(),
        packageInfo: {
            id: manifest.id,
            name: manifest.name,
            description: manifest.description || "",
            version: manifest.version,
            namespace: manifest.namespace,
            createdAt: manifest.createdAt,
            downloadUrl: parts.downloadUrl,
            deltaFilesBaseUrl: `${parts.baseUrl}/files`,
            size: parts.zipSize,
            checksums: {
                sha256: parts.zipChecksum,
            },
            profilesRevision: 0,
            files: parts.files.map((file) => ({ ...file, path: (0, checksum_1.toManifestPath)(file.path) })),
        },
    };
}
//# sourceMappingURL=distribute.js.map