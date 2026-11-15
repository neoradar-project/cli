const BASE_PACKAGE_GITHUB_ORG = "neoradar-project";
const BASE_PACKAGE_GITHUB_REPO = "base-package";

import fs from "fs";
import ky from "ky";
import yauzl from "yauzl";
import path from "path";
import { getCurrentAiracCycle } from "../utils";
import { defaultPackageConfig } from "../definitions/package-config";
import ora, { Ora } from "ora";
import { toMercator } from "@turf/turf";
import { assertSafeNamespace, sanitiseSegment } from "../helper/path-safety";

export interface BasePackageDownload {
  version: string;
  zip: Uint8Array;
}

export type DownloadBasePackage = () => Promise<BasePackageDownload>;

const downloadFromGitHub: DownloadBasePackage = async () => {
  const release = (await ky
    .get(`https://api.github.com/repos/${BASE_PACKAGE_GITHUB_ORG}/${BASE_PACKAGE_GITHUB_REPO}/releases/latest`)
    .json()) as any;
  const zip = new Uint8Array(await (await ky.get(release.zipball_url as string)).arrayBuffer());
  return { version: release.tag_name as string, zip };
};

const extractBasePackage = (zip: Uint8Array, packageOutputDir: string): Promise<void> => {
  fs.mkdirSync(packageOutputDir, { recursive: true });

  return new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(zip), { lazyEntries: true }, (err: any, zipfile: any) => {
      if (err) return reject(err);

      let rootFolderName = "";

      zipfile.on("error", reject);
      zipfile.readEntry();
      zipfile.on("entry", (entry: any) => {
        if (/\/$/.test(entry.fileName)) {
          if (!rootFolderName) {
            rootFolderName = entry.fileName;
          }
          zipfile.readEntry();
        } else {
          zipfile.openReadStream(entry, (err: any, readStream: any) => {
            if (err) return reject(err);

            const relativePath = entry.fileName.replace(rootFolderName, "");
            const outputPath = path.join(packageOutputDir, relativePath);
            fs.mkdirSync(path.dirname(outputPath), { recursive: true });

            const output = fs.createWriteStream(outputPath);
            output.on("error", reject);
            output.on("finish", () => zipfile.readEntry());
            readStream.on("error", reject);
            readStream.pipe(output);
          });
        }
      });

      zipfile.on("end", resolve);
    });
  });
};

const createOtherDirectories = (packageDirectory: string) => {
  const directories = ["sector_files", "euroscope_data", "icao_data", "ASRs"];

  directories.forEach((dir) => {
    const dirPath = path.join(packageDirectory, dir);
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
      console.log(`Created directory: ${dir}`);
    }
  });
};

// An explicit namespace must already be safe; a derived one is made safe, and refused when nothing is left.
const resolveNamespace = (name: string, namespace: string | undefined): string => {
  if (namespace) {
    assertSafeNamespace(namespace, "--namespace");
    return namespace;
  }
  const derived = sanitiseSegment(name);
  if (derived === undefined) {
    throw new Error(`No safe namespace can be derived from the name "${name}"; pass one with --namespace.`);
  }
  return derived;
};

export const initPackage = async (
  packageDirectory: string,
  name: string,
  latitude: number | undefined,
  longitude: number | undefined,
  namespace: string | undefined,
  download: DownloadBasePackage = downloadFromGitHub
) => {
  resolveNamespace(name, namespace);

  const resolvedDirectory = path.resolve(packageDirectory);
  if (fs.existsSync(resolvedDirectory)) {
    throw new Error(`Package directory already exists: ${resolvedDirectory}. Please choose a different name or remove the existing directory.`);
  }

  const spinner = ora(`Initializing package "${name}" in directory: ${packageDirectory}`).start();

  // The outermost folder this call has to make, removed again on failure. Built beside the target so the final rename stays on one volume.
  let outermostCreated: string | undefined;
  for (let folder = path.dirname(resolvedDirectory); !fs.existsSync(folder); folder = path.dirname(folder)) {
    outermostCreated = folder;
  }
  fs.mkdirSync(path.dirname(resolvedDirectory), { recursive: true });
  const stagingDirectory = fs.mkdtempSync(path.join(path.dirname(resolvedDirectory), `.${path.basename(resolvedDirectory)}-init-`));

  try {
    await populatePackage(stagingDirectory, name, latitude, longitude, namespace, download, spinner);
    fs.renameSync(stagingDirectory, resolvedDirectory);
  } catch (error) {
    spinner.stop();
    fs.rmSync(stagingDirectory, { recursive: true, force: true });
    if (outermostCreated) fs.rmSync(outermostCreated, { recursive: true, force: true });
    const reason = (error instanceof Error ? error.message : String(error)).split(stagingDirectory).join(resolvedDirectory);
    throw new Error(`Could not initialise the package at ${resolvedDirectory}, nothing was created: ${reason}`);
  }

  spinner.succeed("Package initialization complete.");
};

const populatePackage = async (
  stagingDirectory: string,
  name: string,
  latitude: number | undefined,
  longitude: number | undefined,
  namespace: string | undefined,
  download: DownloadBasePackage,
  spinner: Ora
) => {
  spinner.text = `Downloading base package from ${BASE_PACKAGE_GITHUB_ORG}/${BASE_PACKAGE_GITHUB_REPO}...`;

  const { version: basePackageVersion, zip } = await download();

  spinner.info(`Found latest version: ${basePackageVersion}`);

  await extractBasePackage(zip, path.join(stagingDirectory, "package"));

  spinner.info("Base package extracted.");

  spinner.text = "Updating manifest.json...";
  const packageJsonPath = path.join(
    stagingDirectory,
    "package",
    "manifest.json"
  );

  // Read the existing manifest.json
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

  // Update the manifest.json with the new information
  packageJson.name = name + " " + getCurrentAiracCycle();
  packageJson.description = `Package for ${name} sector files, AIRAC cycle ${getCurrentAiracCycle()}`;
  packageJson.id =
    name.toUpperCase().replace(/\s+/g, "_") +
    "_" +
    getCurrentAiracCycle();
  packageJson.basePackageVersion = basePackageVersion;
  packageJson.namespace = resolveNamespace(name, namespace);
  spinner.info(`Package namespace: ${packageJson.namespace}`);

  // Convert lat and lon to mercator coordinates if provided
  if (latitude !== undefined && longitude !== undefined) {
    const [mercatorX, mercatorY] = toMercator([longitude, latitude]);
    packageJson.centerPoint = [mercatorX, mercatorY];
  }

  // Write the updated manifest.json back to the file
  fs.writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2));

  spinner.info("manifest.json updated.");

  spinner.text = "Creating additional directories...";
  createOtherDirectories(stagingDirectory);

  spinner.text = "Create config.json file...";
  const configFilePath = path.join(stagingDirectory, "config.json");

  fs.writeFileSync(
    configFilePath,
    JSON.stringify(defaultPackageConfig, null, 2)
  );
  spinner.info("config.json created.");

};
