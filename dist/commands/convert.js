"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.convertSingleSCT = exports.convert = exports.convertAtlasFolder = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const utils_1 = require("../utils");
const ora_1 = __importDefault(require("ora"));
const sct_1 = require("./converter/sct");
const indexer_1 = require("./indexer");
const ese_1 = require("./converter/ese");
const server_dataset_1 = require("../helper/server-dataset");
const path_rules_1 = require("../helper/path-rules");
const runway_preferences_1 = require("../helper/runway-preferences");
const reference_data_1 = require("../helper/reference-data");
const config_1 = require("../helper/config");
const logger_1 = require("../helper/logger");
const atc_data_parser_1 = require("./converter/atc-data-parser");
const asr_1 = __importDefault(require("./converter/asr"));
const atlas_generator_1 = require("./atlas-generator");
const file_scanner_1 = require("../helper/publish/file-scanner");
const topsky_1 = require("./converter/topsky");
const cas_1 = require("./converter/cas");
const logger_2 = __importDefault(require("../helper/logger"));
const convertSCT2AndESEFiles = async (sectorFilesPath, datasetsOutputPath) => {
    const sctSpinner = (0, ora_1.default)("Finding SCT2...").start();
    // Find SCT2 files
    const sctFiles = (0, utils_1.fileFilesWithExtension)(sectorFilesPath, [".sct", ".sct2"]);
    // Find ESE files
    const eseFiles = (0, utils_1.fileFilesWithExtension)(sectorFilesPath, [".ese"]);
    let sctFilePath;
    let eseFilePath;
    let eseResult;
    // Process SCT2 files
    if (sctFiles.length === 0) {
        sctSpinner.fail("No SCT2 files found, skipping SCT2 conversion.");
    }
    else {
        sctFilePath = path_1.default.join(sectorFilesPath, sctFiles[0]);
        // Get ESE file path if available to pass to cliParseSCT
        if (eseFiles.length > 0) {
            eseFilePath = path_1.default.join(sectorFilesPath, eseFiles[0]);
            await (0, sct_1.cliParseSCTESE)(sctSpinner, sctFilePath, eseFilePath, false, datasetsOutputPath);
            if (logger_1.sctParsingErrorCount > 0) {
                sctSpinner.warn(`SCT2 parsing completed with ${logger_1.sctParsingErrorCount} errors. Check logs for details.`);
            }
            else {
                sctSpinner.succeed("SCT2 parsing completed successfully.");
            }
        }
        else {
            sctSpinner.warn("No ESE file found - cannot process SCT2 without ESE file.");
        }
    }
    // Process ESE files
    const eseSpinner = (0, ora_1.default)("Finding ESE...").start();
    if (eseFiles.length === 0) {
        eseSpinner.fail("No ESE files found, skipping ESE conversion.");
    }
    else {
        if (!eseFilePath) {
            eseFilePath = path_1.default.join(sectorFilesPath, eseFiles[0]);
        }
        const config = (0, config_1.parseConfig)(`${sectorFilesPath}/../`);
        try {
            eseResult = await ese_1.eseParser.start(eseSpinner, eseFilePath, datasetsOutputPath, config?.sectorFileFromGNG || false);
            if (logger_1.eseParsingErrorCount > 0) {
                eseSpinner.warn(`ESE parsing completed with ${logger_1.eseParsingErrorCount} errors. Check logs for details.`);
            }
            else {
                eseSpinner.succeed("ESE parsing completed successfully.");
            }
        }
        catch (error) {
            eseSpinner.fail(`Error during ESE conversion: ${error instanceof Error ? error.message : "Unknown error"}`);
        }
    }
    return eseResult;
};
const convertASRFolder = async (packagePath) => {
    const spinner = (0, ora_1.default)("Finding ASR files...").start();
    const asrFolderPath = path_1.default.join(packagePath, "ASRs");
    const profilesOutputPath = path_1.default.join(packagePath, "package", "profiles");
    if (!fs_1.default.existsSync(asrFolderPath)) {
        spinner.info("No ASRs directory found, skipping ASR conversion.");
        return;
    }
    const hasAsrFiles = (dirPath) => {
        try {
            const items = fs_1.default.readdirSync(dirPath);
            for (const item of items) {
                const fullPath = path_1.default.join(dirPath, item);
                const stat = fs_1.default.statSync(fullPath);
                if (stat.isDirectory()) {
                    if (hasAsrFiles(fullPath))
                        return true;
                }
                else if (stat.isFile() && item.toLowerCase().endsWith(".asr")) {
                    return true;
                }
            }
            return false;
        }
        catch (error) {
            return false;
        }
    };
    if (!hasAsrFiles(asrFolderPath)) {
        spinner.info("No ASR files found in ASRs directory, skipping conversion.");
        return;
    }
    try {
        spinner.text = "Converting ASR files to STP profiles...";
        if (!fs_1.default.existsSync(profilesOutputPath)) {
            fs_1.default.mkdirSync(profilesOutputPath, { recursive: true });
        }
        if (fs_1.default.existsSync(profilesOutputPath)) {
            const existingFiles = fs_1.default.readdirSync(profilesOutputPath);
            for (const file of existingFiles) {
                const filePath = path_1.default.join(profilesOutputPath, file);
                const stat = fs_1.default.statSync(filePath);
                if (stat.isFile() && file.endsWith(".stp")) {
                    fs_1.default.unlinkSync(filePath);
                }
            }
        }
        asr_1.default.convertFolder(asrFolderPath, profilesOutputPath);
        spinner.succeed("ASR conversion completed successfully.");
        const countStpFiles = (dirPath) => {
            let count = 0;
            try {
                const items = fs_1.default.readdirSync(dirPath);
                for (const item of items) {
                    const fullPath = path_1.default.join(dirPath, item);
                    const stat = fs_1.default.statSync(fullPath);
                    if (stat.isDirectory()) {
                        count += countStpFiles(fullPath);
                    }
                    else if (stat.isFile() && item.endsWith(".stp")) {
                        count++;
                    }
                }
            }
            catch (error) {
                // Ignore errors when counting
            }
            return count;
        };
        const convertedFilesCount = countStpFiles(profilesOutputPath);
        if (convertedFilesCount > 0) {
            spinner.info(`Converted ${convertedFilesCount} ASR file(s) to STP profiles.`);
        }
    }
    catch (error) {
        spinner.fail(`Error during ASR conversion: ${error instanceof Error ? error.message : "Unknown error"}`);
        console.error("ASR conversion failed:", error);
    }
};
const convertAtlasFolder = async (packagePath) => {
    const spinner = (0, ora_1.default)("Finding Symbols folder...").start();
    const symbolsPath = path_1.default.join(packagePath, "symbols");
    const imagesOutputPath = path_1.default.join(packagePath, "package", "images");
    if (!fs_1.default.existsSync(symbolsPath)) {
        spinner.info("No Symbols directory found, skipping atlas generation.");
        return;
    }
    const hasPngFiles = (dirPath) => {
        try {
            const items = fs_1.default.readdirSync(dirPath);
            for (const item of items) {
                const fullPath = path_1.default.join(dirPath, item);
                const stat = fs_1.default.statSync(fullPath);
                if (stat.isDirectory()) {
                    if (hasPngFiles(fullPath))
                        return true;
                }
                else if (stat.isFile() && item.toLowerCase().endsWith(".png")) {
                    return true;
                }
            }
            return false;
        }
        catch (error) {
            return false;
        }
    };
    if (!hasPngFiles(symbolsPath)) {
        spinner.info("No PNG files found in Symbols directory, skipping atlas generation.");
        return;
    }
    try {
        spinner.text = "Generating texture atlas from PNG files...";
        // Create output directory if it doesn't exist
        if (!fs_1.default.existsSync(imagesOutputPath)) {
            fs_1.default.mkdirSync(imagesOutputPath, { recursive: true });
        }
        await (0, atlas_generator_1.generateAtlas)(symbolsPath, imagesOutputPath);
        spinner.succeed("Atlas generation completed successfully.");
    }
    catch (error) {
        spinner.fail("Atlas generation failed.");
        throw error;
    }
};
exports.convertAtlasFolder = convertAtlasFolder;
const convert = async (packagePath, skipProfiles, timezone) => {
    console.log(`Starting conversion for package environment at path: ${packagePath}`);
    // The TopSky folder is optional, exactly as ASRs/ is; its presence changes what the run will
    // overwrite, so the confirmation text has to know about it before it is printed.
    const hasTopSky = fs_1.default.existsSync(path_1.default.join(packagePath, topsky_1.TOPSKY_FOLDER));
    try {
        (0, file_scanner_1.assertNoLicensedArtifacts)(path_1.default.join(packagePath, "package"), "Conversion");
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
        return;
    }
    // A refused pathRules, runwayPreferences or data/ file stops the run here, before anything is overwritten.
    const refusedReason = (0, server_dataset_1.refusedPathRules)(packagePath) ?? (0, server_dataset_1.refusedRunwayPreferences)(packagePath) ?? (0, server_dataset_1.refusedReferenceData)(packagePath);
    if (refusedReason !== undefined) {
        console.error(refusedReason);
        process.exitCode = 1;
        return;
    }
    let controlledAirspace;
    try {
        controlledAirspace = (0, cas_1.prepareControlledAirspace)(packagePath);
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
        return;
    }
    const confirmMessage = "\n⚠️  CAUTION: This operation will:\n" +
        "   • Override existing geojson datasets with the same names\n" +
        "   • Override fields that require update in the NSE\n" +
        "   • Override existing package symbol data\n" +
        "   • Override the atc-data file\n" +
        (hasTopSky ? `   • Convert ${topsky_1.TOPSKY_FOLDER}/ and overwrite ${(0, topsky_1.topSkyOutputNames)().join(", ")}\n` : "") +
        (skipProfiles ? "" : "   • Override existing STP profiles\n") +
        "   • Override server-dataset.json next to the package folder" +
        (fs_1.default.existsSync(path_1.default.join(packagePath, path_rules_1.PATH_RULES_FILENAME)) ? `, carrying ${path_rules_1.PATH_RULES_FILENAME} as its pathRules` : "") +
        (fs_1.default.existsSync(path_1.default.join(packagePath, runway_preferences_1.RUNWAY_PREFERENCES_FILENAME)) ? `, carrying ${runway_preferences_1.RUNWAY_PREFERENCES_FILENAME} as its runwayPreferences` : "") +
        [reference_data_1.HOLDS_FILENAME, reference_data_1.ALTIMETRY_FILENAME]
            .filter((name) => fs_1.default.existsSync(path_1.default.join(packagePath, reference_data_1.REFERENCE_DATA_FOLDER, name)))
            .map((name) => `, carrying ${reference_data_1.REFERENCE_DATA_FOLDER}/${name}`)
            .join("") +
        "\n" +
        "   • Add missing layers to the manifest\n" +
        "   • Remove retired sections from the NSE: procedure (the server sends it) and mapItemsIndex (the item tables are in the layer files)\n" +
        "IT WILL NOT:\n" +
        "   • Remove or edit existing layers in your manifest\n" +
        "   • Remove custom geojson datasets\n" +
        (skipProfiles ? "" : "   • Remove custom STP profiles\n") +
        "   • Change any systems, images or fonts\n";
    const confirm = await (0, utils_1.askForConfirmation)(confirmMessage);
    if (!confirm) {
        console.log("Conversion aborted by user.");
        return;
    }
    // We first look for the SCT2 file in the package path
    const sectorFilesPath = `${packagePath}/sector_files`;
    const datasetsOutputPath = `${packagePath}/package/datasets`;
    const eseResult = await convertSCT2AndESEFiles(sectorFilesPath, datasetsOutputPath);
    if (controlledAirspace)
        writeCasDataset(datasetsOutputPath, controlledAirspace);
    // After the ESE step, which writes radars.json for the raw video merge, and before the
    // indexer, which picks the new datasets up as map layers.
    const areaSources = await convertTopSkyFolder(packagePath, timezone, eseResult ? new Set(eseResult.parsedEse.position.map((position) => position.identifier)) : undefined);
    if (!skipProfiles) {
        await convertASRFolder(packagePath);
    }
    try {
        await (0, exports.convertAtlasFolder)(packagePath);
    }
    catch (error) {
        console.error(`Conversion stopped: the symbol atlas failed. ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        return;
    }
    const parsedAtcData = await atc_data_parser_1.atcData.parseAtcdata(packagePath, eseResult?.parsedEse);
    // Running the indexer after conversion
    await (0, indexer_1.indexer)(packagePath, true);
    if (eseResult) {
        const artifactSpinner = (0, ora_1.default)("Writing server dataset artifact...").start();
        const written = (0, server_dataset_1.runServerDatasetStep)(packagePath, parsedAtcData, {
            position: eseResult.parsedEse.position,
            procedure: eseResult.parsedEse.procedure,
            vor: eseResult.navaidsByType.vor,
            ndb: eseResult.navaidsByType.ndb,
            fix: eseResult.navaidsByType.fix,
            airport: eseResult.navaidsByType.airport,
        }, artifactSpinner, areaSources);
        if (!written)
            return;
    }
    console.log(`Conversion completed for package environment at path: ${packagePath}`);
};
exports.convert = convert;
// The faces no volume claimed go to neoradar-cli.log, each named.
const writeCasDataset = (datasetsOutputPath, conversion) => {
    const spinner = (0, ora_1.default)(`Writing ${cas_1.CAS_DATASET_FILENAME}...`).start();
    for (const warning of conversion.warnings)
        logger_2.default.warn(`${reference_data_1.REFERENCE_DATA_FOLDER}/${cas_1.CAS_SOURCE_FILENAME}: ${warning}`);
    (0, cas_1.writeControlledAirspace)(datasetsOutputPath, conversion);
    const left = conversion.warnings.length > 0 ? `; ${conversion.warnings.length} face(s) with no volume left out, named in neoradar-cli.log` : "";
    spinner.succeed(`Wrote ${cas_1.CAS_DATASET_FILENAME} with ${conversion.dataset.features.length} volume(s)${left}.`);
};
// The vAcc's area activation sources, empty when there is no areas file to activate.
const convertTopSkyFolder = async (packagePath, timezone, positions) => {
    const spinner = (0, ora_1.default)("Finding TopSky data files...").start();
    const result = await (0, topsky_1.runTopSkyPipeline)(packagePath, {
        timezone: timezone || (0, topsky_1.defaultTimezone)(),
        positions,
        spinner,
    });
    if (result.refused) {
        process.exitCode = 1;
        return {};
    }
    if (!result.ran)
        return {};
    if (result.warnings > 0) {
        spinner.warn(`TopSky conversion completed with ${result.warnings} warnings. Check neoradar-cli.log for details.`);
    }
    spinner.succeed(`TopSky conversion wrote ${result.written.length} dataset file(s).`);
    return result.areaSources ?? {};
};
const convertSingleSCT = async (sctFilePath, layerName) => {
    console.log(`Starting conversion for SCT file at path: ${sctFilePath} with new layer name: ${layerName}`);
    const confirm = await (0, utils_1.askForConfirmation)("\n⚠️  CAUTION: This operation will:\n" +
        "   • Override existing geojson file with the same name as the specified layer name\n" +
        "IT WILL ONLY:\n" +
        "   • Create a single geojson file from the SCT file with the specified layer name\n" +
        "IT WILL NOT:\n" +
        "   • Remove or edit your manifest\n" +
        "   • Change any systems, images or fonts\n");
    if (!confirm) {
        console.log("Conversion aborted by user.");
        return;
    }
    const sctSpinner = (0, ora_1.default)("Starting conversion...").start();
    await (0, sct_1.cliParseSingleSCT)(sctSpinner, sctFilePath, layerName);
    // Perform the conversion logic here
};
exports.convertSingleSCT = convertSingleSCT;
//# sourceMappingURL=convert.js.map