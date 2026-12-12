import ora from "ora";
import fs from "fs";
import path from "path";
import { PackageManifest } from "../definitions/package-defs";
import { PackageFile, ProviderManifest } from "../definitions/provider-defs";
import { zip } from "zip-a-folder";
import { indexer } from "./indexer";
import { calculateZipHash, toManifestPath } from "../helper/publish/checksum";
import { processAllFiles, assertNoLicensedArtifacts, isLicensedArtifact, LICENSED_ARTIFACT_EXCLUDE_PATTERNS } from "../helper/publish//file-scanner";
import { uploadToS3 } from "../helper/publish//s3-uploader";
import { purgeCloudflareCache } from "../helper/publish/cloudflare";
import { applyPublishCredentials, checkPublishConfig, publishLocation } from "../helper/publish/publish-target";
import { postRelease, ReleaseOptions, ReleaseRequest, reportReleaseAnswer, Reporter, resolveStaffTarget, sha256Hex, StaffTarget } from "../helper/publish/release-call";
import { parseConfig } from "../helper/config";
import { assertSafeNamespace } from "../helper/path-safety";
import { fontAliasOf, isClientFont, splitFontFiles } from "../helper/package-fonts";

export interface DistributeIo {
  env: NodeJS.ProcessEnv;
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
  fetch: typeof fetch;
  upload: typeof uploadToS3;
  purge: typeof purgeCloudflareCache;
}

const defaultDistributeIo = (): DistributeIo => ({
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  fetch: globalThis.fetch,
  upload: uploadToS3,
  purge: purgeCloudflareCache,
});

export const distributeCommand = async (
  packageEnvironmentPath: string,
  newPackageName: string | undefined,
  newVersion: string | undefined,
  skipIndexing: boolean | undefined,
  publish?: boolean,
  keepDeploy?: boolean,
  release: ReleaseOptions = {},
  io: DistributeIo = defaultDistributeIo()
) => {
  const spinner = ora("Preparing package for distribution...").start();

  let staffTarget: StaffTarget | undefined;
  if (publish) {
    const resolved = resolveStaffTarget(release, io.env);
    if (typeof resolved === "string") {
      spinner.fail(`${resolved} A publish records its release on the server; nothing was built or uploaded.`);
      process.exitCode = 1;
      return;
    }
    staffTarget = resolved;
  } else if (release.vacc || release.server || release.notes) {
    spinner.warn("--vacc, --server and --notes are read only with --publish; no release is recorded.");
  }

  const manifestPath = `${packageEnvironmentPath}/package/manifest.json`;
  if (!fs.existsSync(manifestPath)) {
    spinner.fail(`Manifest file not found at ${manifestPath}. Please ensure the package environment is set up correctly.`);
    process.exitCode = 1;
    return;
  }

  try {
    assertNoLicensedArtifacts(`${packageEnvironmentPath}/package`, "Distribution");
  } catch (error) {
    spinner.fail(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  try {
    assertSafeNamespace(JSON.parse(fs.readFileSync(manifestPath, "utf-8")).namespace, "manifest.json namespace");
  } catch (error) {
    spinner.fail(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  try {
    if (!skipIndexing) {
      spinner.text = `Running the indexer...`;
      await indexer(packageEnvironmentPath, true);
      spinner.info(`Indexer completed successfully.`);
    }

    spinner.text = `Updating manifest general information...`;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as PackageManifest;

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

    if (fs.existsSync(fontsPath)) {
      const { loadable: fontFiles, ignored } = splitFontFiles(fs.readdirSync(fontsPath));
      if (ignored.length > 0) {
        spinner.warn(`Not listed in the manifest, the client loads only .ttf, .otf and .ttc fonts: ${ignored.join(", ")}`);
      }
      manifest.fonts = manifest.fonts || [];
      const unloadable = manifest.fonts.filter((f) => !isClientFont(f.src));
      if (unloadable.length > 0) {
        spinner.warn(`Manifest fonts the client cannot load, kept as written: ${unloadable.map((f) => `${f.alias} (${f.src})`).join(", ")}`);
      }
      let fontsAdded = 0;
      fontFiles.forEach((fontFile) => {
        const fontName = fontAliasOf(fontFile);
        if (!manifest.fonts.find((f) => f.alias === fontName)) {
          manifest.fonts.push({ alias: fontName, src: `${fontFile}` });
          fontsAdded++;
        }
      });

      if (fontsAdded > 0) {
        spinner.info(`Added ${fontsAdded} new fonts to the manifest.`);
      } else {
        spinner.info("No new fonts to add to the manifest.");
      }
    } else {
      spinner.warn(`Fonts directory not found at ${fontsPath}. Skipping font installation.`);
    }

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    spinner.info(`Manifest updated with new package name: ${newPackageName || manifest.name}`);

    spinner.text = `Preparing package files...`;
    const tempPackagePath = `${packageEnvironmentPath}/temp_package`;
    if (fs.existsSync(tempPackagePath)) {
      fs.rmSync(tempPackagePath, { recursive: true, force: true });
    }

    fs.mkdirSync(tempPackagePath, { recursive: true });

    // Second line of defence behind the refusal above: a licensed database never reaches the zip.
    const packageFiles = fs.readdirSync(`${packageEnvironmentPath}/package`);
    packageFiles.forEach((file) => {
      const sourcePath = `${packageEnvironmentPath}/package/${file}`;
      const destPath = `${tempPackagePath}/${file}`;
      if (isLicensedArtifact(sourcePath)) return;
      if (fs.lstatSync(sourcePath).isDirectory()) {
        fs.cpSync(sourcePath, destPath, { recursive: true, filter: (src) => !isLicensedArtifact(src) });
      } else {
        fs.copyFileSync(sourcePath, destPath);
      }
    });

    const filesToRemove = [".DS_Store", ".gitkeep"];

    spinner.text = `Cleaning up unnecessary files...`;

    let filesRemovedCounter = 0;
    const removeFilesRecursively = (dir: string) => {
      const files = fs.readdirSync(dir);
      files.forEach((file) => {
        const filePath = `${dir}/${file}`;
        if (fs.lstatSync(filePath).isDirectory()) {
          removeFilesRecursively(filePath);
        } else if (filesToRemove.includes(file)) {
          fs.unlinkSync(filePath);
          spinner.info(`Removed file: ${filePath}`);
          filesRemovedCounter++;
        }
      });
    };
    removeFilesRecursively(tempPackagePath);

    spinner.info(`Package files prepared for distribution. Removed ${filesRemovedCounter} unnecessary files.`);

    spinner.text = `Creating zip file for distribution...`;
    if (!fs.existsSync(tempPackagePath)) {
      spinner.fail(`Temporary package path does not exist: ${tempPackagePath}. Please ensure the package environment is set up correctly.`);
      process.exitCode = 1;
      return;
    }

    if (!fs.existsSync(`${packageEnvironmentPath}/dist`)) {
      fs.mkdirSync(`${packageEnvironmentPath}/dist`, { recursive: true });
      spinner.info(`Created dist directory at ${packageEnvironmentPath}/dist`);
    }

    const zipFilePath = `${packageEnvironmentPath}/dist/${newPackageID}.zip`;
    await zip(tempPackagePath, zipFilePath);

    fs.rmSync(tempPackagePath, { recursive: true, force: true });
    spinner.info(`Temporary package directory cleaned up: ${tempPackagePath}`);

    spinner.succeed(`Package prepared for distribution successfully! Zip file created at: ${zipFilePath}`);

    if (publish && staffTarget) {
      const exitCode = await handlePublishing(packageEnvironmentPath, newPackageID, manifest, zipFilePath, spinner, io, staffTarget, release.notes, keepDeploy);
      if (exitCode !== 0) process.exitCode = exitCode;
    }
  } catch (error) {
    spinner.fail(`Failed to prepare package for distribution: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }
};

// Uploads the zip, the delta tree and the provider manifest, purges the CDN copy, then records the release. Returns the exit code.
async function handlePublishing(
  packageEnvironmentPath: string,
  packageId: string,
  manifest: PackageManifest,
  zipFilePath: string,
  spinner: any,
  io: DistributeIo,
  staffTarget: StaffTarget,
  notes: string | undefined,
  keepDeploy?: boolean
): Promise<number> {
  spinner.text = "Reading publish configuration...";

  const config = parseConfig(`${packageEnvironmentPath}`);
  if (!config) {
    spinner.fail(`Configuration file not found or invalid at ${packageEnvironmentPath}/config.json. Please create a valid configuration file.`);
    return 1;
  }

  if (!config.publish) {
    spinner.fail("config.json has no publish block, so nothing was uploaded and no release was recorded.");
    return 1;
  }

  const publishConfig = config.publish;
  const configProblem = checkPublishConfig(publishConfig);
  if (configProblem) {
    spinner.fail(configProblem);
    return 1;
  }
  const { provider, s3Path, baseUrl } = publishLocation(publishConfig, packageId);
  spinner.info(applyPublishCredentials(publishConfig, io.env));

  spinner.text = "Setting up deployment structure...";

  const deployDir = path.join(packageEnvironmentPath, "deploy");
  const distDir = path.join(deployDir, "dist");
  const filesDir = path.join(deployDir, "files");

  if (fs.existsSync(deployDir)) {
    fs.rmSync(deployDir, { recursive: true, force: true });
  }
  fs.mkdirSync(distDir, { recursive: true });
  fs.mkdirSync(filesDir, { recursive: true });

  const deployZipPath = path.join(distDir, path.basename(zipFilePath));
  fs.copyFileSync(zipFilePath, deployZipPath);

  spinner.text = "Calculating package checksums...";

  const zipSize = fs.statSync(deployZipPath).size;
  const zipChecksum = await calculateZipHash(deployZipPath);

  spinner.text = "Processing package files for delta updates...";

  const packageDir = path.join(packageEnvironmentPath, "package");
  const packageFiles = await processAllFiles(packageDir, LICENSED_ARTIFACT_EXCLUDE_PATTERNS, true);

  for (const file of packageFiles) {
    const sourcePath = path.join(packageDir, file.path);
    const targetPath = path.join(filesDir, file.path);

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
  }

  spinner.text = "Generating provider manifest...";

  const downloadUrl = publishConfig.downloadUrl || `${baseUrl}/dist/${path.basename(zipFilePath)}`;
  const providerManifest = buildProviderManifest(manifest, { downloadUrl, baseUrl, zipSize, zipChecksum, files: packageFiles, now: new Date() });

  const manifestOutputPath = path.join(deployDir, "manifest.json");
  const manifestBytes = Buffer.from(JSON.stringify(providerManifest, null, 2), "utf-8");
  fs.writeFileSync(manifestOutputPath, manifestBytes);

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
  } catch (error) {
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
    } else {
      try {
        spinner.text = "Purging Cloudflare cache...";
        const purgeUrls = [`${baseUrl}/manifest.json`, downloadUrl, ...(publishConfig.purgeUrls || [])];
        const purged = await io.purge({
          zoneId: publishConfig.cloudflare.zoneId,
          apiToken,
          urls: purgeUrls,
        });
        spinner.info(`Purged Cloudflare cache for ${purged} URL(s).`);
      } catch (error) {
        // The upload already succeeded; the server's release check says if the CDN still serves the old manifest.
        spinner.warn(`Cloudflare cache purge failed: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    }
  }

  const shouldKeepDeploy = keepDeploy || publishConfig.keepDeploy;
  if (shouldKeepDeploy) {
    spinner.info(`Deploy directory preserved at: ${deployDir}`);
  } else {
    fs.rmSync(deployDir, { recursive: true, force: true });
    spinner.info("Deploy directory cleaned up");
  }

  spinner.stop();
  const reporter = new Reporter(io, [staffTarget.token]);
  const request: ReleaseRequest = {
    kind: "package",
    version: providerManifest.packageInfo.version,
    profilesRevision: 0,
    manifestSha256: sha256Hex(manifestBytes),
    ...(notes ? { notes } : {}),
  };
  reporter.out(`Recording the package release ${request.version} for ${staffTarget.vacc} on ${staffTarget.baseUrl}...`);
  const answer = await postRelease(staffTarget, request, io.fetch);
  const retry = `neoradar-cli distribute-profiles ${packageEnvironmentPath} --release-only --vacc ${staffTarget.vacc} --server ${staffTarget.baseUrl}`;
  return reportReleaseAnswer(reporter, request, answer, retry);
}

export interface ProviderManifestParts {
  downloadUrl: string;
  baseUrl: string;
  zipSize: number;
  zipChecksum: string;
  files: PackageFile[];
  now: Date;
}

// A full package release: profilesRevision starts again at 0.
export function buildProviderManifest(manifest: PackageManifest, parts: ProviderManifestParts): ProviderManifest {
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
      files: parts.files.map((file) => ({ ...file, path: toManifestPath(file.path) })),
    },
  };
}
