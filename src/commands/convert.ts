import fs from "fs";
import path from "path";
import { askForConfirmation, fileFilesWithExtension as findFilesWithExtension } from "../utils";
import ora from "ora";
import { cliParseSCTESE, cliParseSingleSCT } from "./converter/sct";
import { indexer } from "./indexer";
import { EseParseResult, eseParser } from "./converter/ese";
import { AreaActivationSources, refusedPathRules, refusedReferenceData, refusedRunwayPreferences, runServerDatasetStep } from "../helper/server-dataset";
import { PATH_RULES_FILENAME } from "../helper/path-rules";
import { RUNWAY_PREFERENCES_FILENAME } from "../helper/runway-preferences";
import { ALTIMETRY_FILENAME, HOLDS_FILENAME, REFERENCE_DATA_FOLDER } from "../helper/reference-data";
import { parseConfig } from "../helper/config";
import { eseParsingErrorCount, sctParsingErrorCount } from "../helper/logger";
import { atcData } from "./converter/atc-data-parser";
import AsrFolderConverter from "./converter/asr";
import { generateAtlas } from "./atlas-generator";
import { assertNoLicensedArtifacts } from "../helper/publish/file-scanner";
import { defaultTimezone, runTopSkyPipeline, TOPSKY_FOLDER, topSkyOutputNames } from "./converter/topsky";
import { CAS_DATASET_FILENAME, CAS_SOURCE_FILENAME, CasConversion, prepareControlledAirspace, writeControlledAirspace } from "./converter/cas";
import logger from "../helper/logger";

const convertSCT2AndESEFiles = async (sectorFilesPath: string, datasetsOutputPath: string) => {
  const sctSpinner = ora("Finding SCT2...").start();

  // Find SCT2 files
  const sctFiles = findFilesWithExtension(sectorFilesPath, [".sct", ".sct2"]);

  // Find ESE files
  const eseFiles = findFilesWithExtension(sectorFilesPath, [".ese"]);

  let sctFilePath: string | undefined;
  let eseFilePath: string | undefined;
  let eseResult: EseParseResult | undefined;

  // Process SCT2 files
  if (sctFiles.length === 0) {
    sctSpinner.fail("No SCT2 files found, skipping SCT2 conversion.");
  } else {
    sctFilePath = path.join(sectorFilesPath, sctFiles[0]);

    // Get ESE file path if available to pass to cliParseSCT
    if (eseFiles.length > 0) {
      eseFilePath = path.join(sectorFilesPath, eseFiles[0]);
      await cliParseSCTESE(sctSpinner, sctFilePath, eseFilePath, false, datasetsOutputPath);

      if (sctParsingErrorCount > 0) {
        sctSpinner.warn(`SCT2 parsing completed with ${sctParsingErrorCount} errors. Check logs for details.`);
      } else {
        sctSpinner.succeed("SCT2 parsing completed successfully.");
      }
    } else {
      sctSpinner.warn("No ESE file found - cannot process SCT2 without ESE file.");
    }
  }

  // Process ESE files
  const eseSpinner = ora("Finding ESE...").start();

  if (eseFiles.length === 0) {
    eseSpinner.fail("No ESE files found, skipping ESE conversion.");
  } else {
    if (!eseFilePath) {
      eseFilePath = path.join(sectorFilesPath, eseFiles[0]);
    }

    const config = parseConfig(`${sectorFilesPath}/../`);

    try {
      eseResult = await eseParser.start(eseSpinner, eseFilePath, datasetsOutputPath, config?.sectorFileFromGNG || false);

      if (eseParsingErrorCount > 0) {
        eseSpinner.warn(`ESE parsing completed with ${eseParsingErrorCount} errors. Check logs for details.`);
      } else {
        eseSpinner.succeed("ESE parsing completed successfully.");
      }
    } catch (error) {
      eseSpinner.fail(`Error during ESE conversion: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
  }

  return eseResult;
};

const convertASRFolder = async (packagePath: string) => {
  const spinner = ora("Finding ASR files...").start();

  const asrFolderPath = path.join(packagePath, "ASRs");
  const profilesOutputPath = path.join(packagePath, "package", "profiles");

  if (!fs.existsSync(asrFolderPath)) {
    spinner.info("No ASRs directory found, skipping ASR conversion.");
    return;
  }

  const hasAsrFiles = (dirPath: string): boolean => {
    try {
      const items = fs.readdirSync(dirPath);
      for (const item of items) {
        const fullPath = path.join(dirPath, item);
        const stat = fs.statSync(fullPath);

        if (stat.isDirectory()) {
          if (hasAsrFiles(fullPath)) return true;
        } else if (stat.isFile() && item.toLowerCase().endsWith(".asr")) {
          return true;
        }
      }
      return false;
    } catch (error) {
      return false;
    }
  };

  if (!hasAsrFiles(asrFolderPath)) {
    spinner.info("No ASR files found in ASRs directory, skipping conversion.");
    return;
  }

  try {
    spinner.text = "Converting ASR files to STP profiles...";

    if (!fs.existsSync(profilesOutputPath)) {
      fs.mkdirSync(profilesOutputPath, { recursive: true });
    }

    if (fs.existsSync(profilesOutputPath)) {
      const existingFiles = fs.readdirSync(profilesOutputPath);
      for (const file of existingFiles) {
        const filePath = path.join(profilesOutputPath, file);
        const stat = fs.statSync(filePath);
        if (stat.isFile() && file.endsWith(".stp")) {
          fs.unlinkSync(filePath);
        }
      }
    }

    AsrFolderConverter.convertFolder(asrFolderPath, profilesOutputPath);

    spinner.succeed("ASR conversion completed successfully.");

    const countStpFiles = (dirPath: string): number => {
      let count = 0;
      try {
        const items = fs.readdirSync(dirPath);
        for (const item of items) {
          const fullPath = path.join(dirPath, item);
          const stat = fs.statSync(fullPath);

          if (stat.isDirectory()) {
            count += countStpFiles(fullPath);
          } else if (stat.isFile() && item.endsWith(".stp")) {
            count++;
          }
        }
      } catch (error) {
        // Ignore errors when counting
      }
      return count;
    };

    const convertedFilesCount = countStpFiles(profilesOutputPath);

    if (convertedFilesCount > 0) {
      spinner.info(`Converted ${convertedFilesCount} ASR file(s) to STP profiles.`);
    }
  } catch (error) {
    spinner.fail(`Error during ASR conversion: ${error instanceof Error ? error.message : "Unknown error"}`);
    console.error("ASR conversion failed:", error);
  }
};

export const convertAtlasFolder = async (packagePath: string) => {
  const spinner = ora("Finding Symbols folder...").start();

  const symbolsPath = path.join(packagePath, "symbols");
  const imagesOutputPath = path.join(packagePath, "package", "images");

  if (!fs.existsSync(symbolsPath)) {
    spinner.info("No Symbols directory found, skipping atlas generation.");
    return;
  }

  const hasPngFiles = (dirPath: string): boolean => {
    try {
      const items = fs.readdirSync(dirPath);
      for (const item of items) {
        const fullPath = path.join(dirPath, item);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          if (hasPngFiles(fullPath)) return true;
        } else if (stat.isFile() && item.toLowerCase().endsWith(".png")) {
          return true;
        }
      }
      return false;
    } catch (error) {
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
    if (!fs.existsSync(imagesOutputPath)) {
      fs.mkdirSync(imagesOutputPath, { recursive: true });
    }

    await generateAtlas(symbolsPath, imagesOutputPath);
    spinner.succeed("Atlas generation completed successfully.");
  } catch (error) {
    spinner.fail("Atlas generation failed.");
    throw error;
  }
};

export const convert = async (packagePath: string, skipProfiles: boolean, timezone?: string) => {
  console.log(`Starting conversion for package environment at path: ${packagePath}`);

  // The TopSky folder is optional, exactly as ASRs/ is; its presence changes what the run will
  // overwrite, so the confirmation text has to know about it before it is printed.
  const hasTopSky = fs.existsSync(path.join(packagePath, TOPSKY_FOLDER));

  try {
    assertNoLicensedArtifacts(path.join(packagePath, "package"), "Conversion");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  // A refused pathRules, runwayPreferences or data/ file stops the run here, before anything is overwritten.
  const refusedReason = refusedPathRules(packagePath) ?? refusedRunwayPreferences(packagePath) ?? refusedReferenceData(packagePath);
  if (refusedReason !== undefined) {
    console.error(refusedReason);
    process.exitCode = 1;
    return;
  }
  let controlledAirspace: CasConversion | undefined;
  try {
    controlledAirspace = prepareControlledAirspace(packagePath);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  const confirmMessage =
    "\n⚠️  CAUTION: This operation will:\n" +
    "   • Override existing geojson datasets with the same names\n" +
    "   • Override fields that require update in the NSE\n" +
    "   • Override existing package symbol data\n" +
    "   • Override the atc-data file\n" +
    (hasTopSky ? `   • Convert ${TOPSKY_FOLDER}/ and overwrite ${topSkyOutputNames().join(", ")}\n` : "") +
    (skipProfiles ? "" : "   • Override existing STP profiles\n") +
    "   • Override server-dataset.json next to the package folder" +
    (fs.existsSync(path.join(packagePath, PATH_RULES_FILENAME)) ? `, carrying ${PATH_RULES_FILENAME} as its pathRules` : "") +
    (fs.existsSync(path.join(packagePath, RUNWAY_PREFERENCES_FILENAME)) ? `, carrying ${RUNWAY_PREFERENCES_FILENAME} as its runwayPreferences` : "") +
    [HOLDS_FILENAME, ALTIMETRY_FILENAME]
      .filter((name) => fs.existsSync(path.join(packagePath, REFERENCE_DATA_FOLDER, name)))
      .map((name) => `, carrying ${REFERENCE_DATA_FOLDER}/${name}`)
      .join("") +
    "\n" +
    "   • Add missing layers to the manifest\n" +
    "   • Remove retired sections from the NSE: procedure (the server sends it) and mapItemsIndex (the item tables are in the layer files)\n" +
    "IT WILL NOT:\n" +
    "   • Remove or edit existing layers in your manifest\n" +
    "   • Remove custom geojson datasets\n" +
    (skipProfiles ? "" : "   • Remove custom STP profiles\n") +
    "   • Change any systems, images or fonts\n";

  const confirm = await askForConfirmation(confirmMessage);

  if (!confirm) {
    console.log("Conversion aborted by user.");
    return;
  }

  // We first look for the SCT2 file in the package path
  const sectorFilesPath = `${packagePath}/sector_files`;
  const datasetsOutputPath = `${packagePath}/package/datasets`;

  const eseResult = await convertSCT2AndESEFiles(sectorFilesPath, datasetsOutputPath);
  if (controlledAirspace) writeCasDataset(datasetsOutputPath, controlledAirspace);

  // After the ESE step, which writes radars.json for the raw video merge, and before the
  // indexer, which picks the new datasets up as map layers.
  const areaSources = await convertTopSkyFolder(packagePath, timezone, eseResult ? new Set(eseResult.parsedEse.position.map((position) => position.identifier)) : undefined);
  if (!skipProfiles) {
    await convertASRFolder(packagePath);
  }
  try {
    await convertAtlasFolder(packagePath);
  } catch (error) {
    console.error(`Conversion stopped: the symbol atlas failed. ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }
  const parsedAtcData = await atcData.parseAtcdata(packagePath, eseResult?.parsedEse);

  // Running the indexer after conversion
  await indexer(packagePath, true);

  if (eseResult) {
    const artifactSpinner = ora("Writing server dataset artifact...").start();
    const written = runServerDatasetStep(
      packagePath,
      parsedAtcData,
      {
        position: eseResult.parsedEse.position,
        procedure: eseResult.parsedEse.procedure,
        vor: eseResult.navaidsByType.vor,
        ndb: eseResult.navaidsByType.ndb,
        fix: eseResult.navaidsByType.fix,
        airport: eseResult.navaidsByType.airport,
      },
      artifactSpinner,
      areaSources
    );
    if (!written) return;
  }

  console.log(`Conversion completed for package environment at path: ${packagePath}`);
};

// The faces no volume claimed go to neoradar-cli.log, each named.
const writeCasDataset = (datasetsOutputPath: string, conversion: CasConversion): void => {
  const spinner = ora(`Writing ${CAS_DATASET_FILENAME}...`).start();
  for (const warning of conversion.warnings) logger.warn(`${REFERENCE_DATA_FOLDER}/${CAS_SOURCE_FILENAME}: ${warning}`);
  writeControlledAirspace(datasetsOutputPath, conversion);
  const left = conversion.warnings.length > 0 ? `; ${conversion.warnings.length} face(s) with no volume left out, named in neoradar-cli.log` : "";
  spinner.succeed(`Wrote ${CAS_DATASET_FILENAME} with ${conversion.dataset.features.length} volume(s)${left}.`);
};

// The vAcc's area activation sources, empty when there is no areas file to activate.
const convertTopSkyFolder = async (packagePath: string, timezone?: string, positions?: ReadonlySet<string>): Promise<AreaActivationSources> => {
  const spinner = ora("Finding TopSky data files...").start();
  const result = await runTopSkyPipeline(packagePath, {
    timezone: timezone || defaultTimezone(),
    positions,
    spinner,
  });

  if (result.refused) {
    process.exitCode = 1;
    return {};
  }
  if (!result.ran) return {};

  if (result.warnings > 0) {
    spinner.warn(`TopSky conversion completed with ${result.warnings} warnings. Check neoradar-cli.log for details.`);
  }
  spinner.succeed(`TopSky conversion wrote ${result.written.length} dataset file(s).`);
  return result.areaSources ?? {};
};

export const convertSingleSCT = async (sctFilePath: string, layerName: string) => {
  console.log(`Starting conversion for SCT file at path: ${sctFilePath} with new layer name: ${layerName}`);

  const confirm = await askForConfirmation(
    "\n⚠️  CAUTION: This operation will:\n" +
      "   • Override existing geojson file with the same name as the specified layer name\n" +
      "IT WILL ONLY:\n" +
      "   • Create a single geojson file from the SCT file with the specified layer name\n" +
      "IT WILL NOT:\n" +
      "   • Remove or edit your manifest\n" +
      "   • Change any systems, images or fonts\n"
  );

  if (!confirm) {
    console.log("Conversion aborted by user.");
    return;
  }

  const sctSpinner = ora("Starting conversion...").start();
  await cliParseSingleSCT(sctSpinner, sctFilePath, layerName);

  // Perform the conversion logic here
};
