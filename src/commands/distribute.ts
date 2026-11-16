import ora from "ora";
import fs from "fs";
import path from "path";
import { PackageManifest } from "../definitions/package-defs";
import { ProviderManifest } from "../definitions/provider-defs";
import { zip } from "zip-a-folder";
import { indexer } from "./indexer";
import { calculateZipHash } from "../helper/publish/checksum";
import { processAllFiles, assertNoLicensedArtifacts, isLicensedArtifact, LICENSED_ARTIFACT_EXCLUDE_PATTERNS } from "../helper/publish//file-scanner";
import { uploadToS3 } from "../helper/publish//s3-uploader";
import { purgeCloudflareCache } from "../helper/publish/cloudflare";
import { parseConfig } from "../helper/config";
import { assertSafeNamespace } from "../helper/path-safety";
import { fontAliasOf, isClientFont, splitFontFiles } from "../helper/package-fonts";

export const distributeCommand = async (
  packageEnvironmentPath: string,
  newPackageName: string | undefined,
  newVersion: string | undefined,
  skipIndexing: boolean | undefined,
  publish?: boolean,
  keepDeploy?: boolean
) => {
  const spinner = ora("Preparing package for distribution...").start();

  const manifestPath = `${packageEnvironmentPath}/package/manifest.json`;
  if (!fs.existsSync(manifestPath)) {
    return spinner.fail(`Manifest file not found at ${manifestPath}. Please ensure the package environment is set up correctly.`);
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

    if (publish) {
      await handlePublishing(packageEnvironmentPath, newPackageID, manifest, zipFilePath, spinner, keepDeploy);
    }
  } catch (error) {
    spinner.fail(`Failed to prepare package for distribution: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
};

async function handlePublishing(
  packageEnvironmentPath: string,
  packageId: string,
  manifest: PackageManifest,
  zipFilePath: string,
  spinner: any,
  keepDeploy?: boolean
) {
  spinner.text = "Reading publish configuration...";

  const config = parseConfig(`${packageEnvironmentPath}`);
  if (!config) {
    spinner.fail(`Configuration file not found or invalid at ${packageEnvironmentPath}/config.json. Please create a valid configuration file.`);
    return;
  }

  if (!config.publish) {
    spinner.info("Publish configuration not found, skipping publishing step.");
    return;
  }

  const publishConfig = config.publish;

  const provider = publishConfig.provider || "s3";

  if (!publishConfig.bucketName) {
    spinner.fail("publish config must contain bucketName");
    return;
  }

  if (provider === "s3" && !publishConfig.region) {
    spinner.fail("publish config must contain region for S3");
    return;
  }

  if (provider === "r2") {
    if (!publishConfig.endpoint) {
      spinner.fail("publish config with provider 'r2' must contain endpoint, e.g. https://<account-id>.r2.cloudflarestorage.com");
      return;
    }
    if (!publishConfig.baseUrl) {
      spinner.fail(
        "publish config with provider 'r2' must contain baseUrl (your public R2 custom domain, e.g. https://pkg.neoradar.app/<path>) - the R2 S3 endpoint is not publicly readable"
      );
      return;
    }
  }

  if (publishConfig.envVariableAccessKeyId && publishConfig.envVariableSecretAccessKey) {
    if (process.env[publishConfig.envVariableAccessKeyId]) {
      process.env.AWS_ACCESS_KEY_ID = process.env[publishConfig.envVariableAccessKeyId];
    }
    if (process.env[publishConfig.envVariableSecretAccessKey]) {
      process.env.AWS_SECRET_ACCESS_KEY = process.env[publishConfig.envVariableSecretAccessKey];
    }
    spinner.info("Using custom environment variables for AWS credentials");
  } else {
    spinner.info("Using default AWS credential chain (~/.aws/credentials, IAM roles, etc.)");
  }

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

  const s3Path = publishConfig.s3Path || packageId;
  const baseUrl = publishConfig.baseUrl || `https://${publishConfig.bucketName}.s3.${publishConfig.region}.amazonaws.com/${s3Path}`;
  const downloadUrl = publishConfig.downloadUrl || `${baseUrl}/dist/${path.basename(zipFilePath)}`;

  const providerManifest: ProviderManifest = {
    schemaVersion: "1.0.0",
    updatedAt: new Date().toISOString(),
    packageInfo: {
      id: manifest.id,
      name: manifest.name,
      description: manifest.description || "",
      version: manifest.version,
      namespace: manifest.namespace,
      createdAt: manifest.createdAt,
      downloadUrl: downloadUrl,
      deltaFilesBaseUrl: `${baseUrl}/files`,
      size: zipSize,
      checksums: {
        sha256: zipChecksum,
      },
      files: packageFiles,
    },
  };

  const manifestOutputPath = path.join(deployDir, "manifest.json");
  fs.writeFileSync(manifestOutputPath, JSON.stringify(providerManifest, null, 2));

  spinner.info(`Provider manifest generated: ${manifestOutputPath}`);
  spinner.info(`Delta files set up in: ${filesDir}`);
  spinner.info(`Total files: ${packageFiles.length}`);

  spinner.text = provider === "r2" ? "Uploading to R2 (Cloudflare)..." : "Uploading to S3...";

  try {
    await uploadToS3(deployDir, {
      region: publishConfig.region,
      bucket: publishConfig.bucketName,
      path: s3Path,
      makePublic: publishConfig.makePublic !== false,
      provider,
      endpoint: publishConfig.endpoint,
      cacheControl: publishConfig.cacheControl,
    });

    spinner.succeed("Package published successfully!");
    spinner.info(`Package available at: ${baseUrl}`);
    spinner.info(`Manifest URL: ${baseUrl}/manifest.json`);
    spinner.info(`Download URL: ${downloadUrl}`);

    if (publishConfig.cloudflare?.zoneId) {
      const tokenEnv = publishConfig.cloudflare.envVariableApiToken || "CF_API_TOKEN";
      const apiToken = process.env[tokenEnv];

      if (!apiToken) {
        spinner.warn(`Cloudflare cache purge skipped: environment variable ${tokenEnv} is not set.`);
      } else {
        try {
          spinner.text = "Purging Cloudflare cache...";
          const purgeUrls = [`${baseUrl}/manifest.json`, downloadUrl, ...(publishConfig.purgeUrls || [])];
          const purged = await purgeCloudflareCache({
            zoneId: publishConfig.cloudflare.zoneId,
            apiToken,
            urls: purgeUrls,
          });
          spinner.info(`Purged Cloudflare cache for ${purged} URL(s).`);
        } catch (error) {
          // The publish itself already succeeded; a purge failure should not fail the run.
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
  } catch (error) {
    spinner.fail(`Failed to upload to ${provider === "r2" ? "R2" : "S3"}: ${error instanceof Error ? error.message : "Unknown error"}`);
    throw error;
  }
}
