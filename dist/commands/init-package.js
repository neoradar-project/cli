"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initPackage = void 0;
const BASE_PACKAGE_GITHUB_ORG = "neoradar-project";
const BASE_PACKAGE_GITHUB_REPO = "base-package";
const fs_1 = __importDefault(require("fs"));
const ky_1 = __importDefault(require("ky"));
const yauzl_1 = __importDefault(require("yauzl"));
const path_1 = __importDefault(require("path"));
const utils_1 = require("../utils");
const package_config_1 = require("../definitions/package-config");
const ora_1 = __importDefault(require("ora"));
const path_safety_1 = require("../helper/path-safety");
const downloadFromGitHub = async () => {
    const release = (await ky_1.default
        .get(`https://api.github.com/repos/${BASE_PACKAGE_GITHUB_ORG}/${BASE_PACKAGE_GITHUB_REPO}/releases/latest`)
        .json());
    const zip = new Uint8Array(await (await ky_1.default.get(release.zipball_url)).arrayBuffer());
    return { version: release.tag_name, zip };
};
const extractBasePackage = (zip, packageOutputDir) => {
    fs_1.default.mkdirSync(packageOutputDir, { recursive: true });
    return new Promise((resolve, reject) => {
        yauzl_1.default.fromBuffer(Buffer.from(zip), { lazyEntries: true }, (err, zipfile) => {
            if (err)
                return reject(err);
            let rootFolderName = "";
            zipfile.on("error", reject);
            zipfile.readEntry();
            zipfile.on("entry", (entry) => {
                if (/\/$/.test(entry.fileName)) {
                    if (!rootFolderName) {
                        rootFolderName = entry.fileName;
                    }
                    zipfile.readEntry();
                }
                else {
                    zipfile.openReadStream(entry, (err, readStream) => {
                        if (err)
                            return reject(err);
                        const relativePath = entry.fileName.replace(rootFolderName, "");
                        const outputPath = path_1.default.join(packageOutputDir, relativePath);
                        fs_1.default.mkdirSync(path_1.default.dirname(outputPath), { recursive: true });
                        const output = fs_1.default.createWriteStream(outputPath);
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
const createOtherDirectories = (packageDirectory) => {
    const directories = ["sector_files", "euroscope_data", "icao_data", "ASRs"];
    directories.forEach((dir) => {
        const dirPath = path_1.default.join(packageDirectory, dir);
        if (!fs_1.default.existsSync(dirPath)) {
            fs_1.default.mkdirSync(dirPath, { recursive: true });
            console.log(`Created directory: ${dir}`);
        }
    });
};
// An explicit namespace must already be safe; a derived one is made safe, and refused when nothing is left.
const resolveNamespace = (name, namespace) => {
    if (namespace) {
        (0, path_safety_1.assertSafeNamespace)(namespace, "--namespace");
        return namespace;
    }
    const derived = (0, path_safety_1.sanitiseSegment)(name);
    if (derived === undefined) {
        throw new Error(`No safe namespace can be derived from the name "${name}"; pass one with --namespace.`);
    }
    return derived;
};
const initPackage = async (packageDirectory, name, namespace, download = downloadFromGitHub) => {
    resolveNamespace(name, namespace);
    const resolvedDirectory = path_1.default.resolve(packageDirectory);
    if (fs_1.default.existsSync(resolvedDirectory)) {
        throw new Error(`Package directory already exists: ${resolvedDirectory}. Please choose a different name or remove the existing directory.`);
    }
    const spinner = (0, ora_1.default)(`Initializing package "${name}" in directory: ${packageDirectory}`).start();
    // The outermost folder this call has to make, removed again on failure. Built beside the target so the final rename stays on one volume.
    let outermostCreated;
    for (let folder = path_1.default.dirname(resolvedDirectory); !fs_1.default.existsSync(folder); folder = path_1.default.dirname(folder)) {
        outermostCreated = folder;
    }
    fs_1.default.mkdirSync(path_1.default.dirname(resolvedDirectory), { recursive: true });
    const stagingDirectory = fs_1.default.mkdtempSync(path_1.default.join(path_1.default.dirname(resolvedDirectory), `.${path_1.default.basename(resolvedDirectory)}-init-`));
    try {
        await populatePackage(stagingDirectory, name, namespace, download, spinner);
        fs_1.default.renameSync(stagingDirectory, resolvedDirectory);
    }
    catch (error) {
        spinner.stop();
        fs_1.default.rmSync(stagingDirectory, { recursive: true, force: true });
        if (outermostCreated)
            fs_1.default.rmSync(outermostCreated, { recursive: true, force: true });
        const reason = (error instanceof Error ? error.message : String(error)).split(stagingDirectory).join(resolvedDirectory);
        throw new Error(`Could not initialise the package at ${resolvedDirectory}, nothing was created: ${reason}`);
    }
    spinner.succeed("Package initialization complete.");
};
exports.initPackage = initPackage;
const populatePackage = async (stagingDirectory, name, namespace, download, spinner) => {
    spinner.text = `Downloading base package from ${BASE_PACKAGE_GITHUB_ORG}/${BASE_PACKAGE_GITHUB_REPO}...`;
    const { version: basePackageVersion, zip } = await download();
    spinner.info(`Found latest version: ${basePackageVersion}`);
    await extractBasePackage(zip, path_1.default.join(stagingDirectory, "package"));
    spinner.info("Base package extracted.");
    spinner.text = "Updating manifest.json...";
    const packageJsonPath = path_1.default.join(stagingDirectory, "package", "manifest.json");
    // Read the existing manifest.json
    const packageJson = JSON.parse(fs_1.default.readFileSync(packageJsonPath, "utf8"));
    // Update the manifest.json with the new information
    packageJson.name = name + " " + (0, utils_1.getCurrentAiracCycle)();
    packageJson.description = `Package for ${name} sector files, AIRAC cycle ${(0, utils_1.getCurrentAiracCycle)()}`;
    packageJson.id =
        name.toUpperCase().replace(/\s+/g, "_") +
            "_" +
            (0, utils_1.getCurrentAiracCycle)();
    packageJson.namespace = resolveNamespace(name, namespace);
    spinner.info(`Package namespace: ${packageJson.namespace}`);
    // Write the updated manifest.json back to the file
    fs_1.default.writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2));
    spinner.info("manifest.json updated.");
    spinner.text = "Creating additional directories...";
    createOtherDirectories(stagingDirectory);
    spinner.text = "Create config.json file...";
    const configFilePath = path_1.default.join(stagingDirectory, "config.json");
    fs_1.default.writeFileSync(configFilePath, JSON.stringify(package_config_1.defaultPackageConfig, null, 2));
    spinner.info("config.json created.");
};
//# sourceMappingURL=init-package.js.map