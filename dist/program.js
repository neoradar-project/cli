"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.pathCommandRunners = void 0;
exports.buildProgram = buildProgram;
const commander_1 = require("commander");
const path_1 = __importDefault(require("path"));
const version_json_1 = __importDefault(require("./version.json"));
const init_package_1 = require("./commands/init-package");
const convert_1 = require("./commands/convert");
const indexer_1 = require("./commands/indexer");
const distribute_1 = require("./commands/distribute");
const distribute_profiles_1 = require("./commands/distribute-profiles");
const convert_topsky_1 = require("./commands/convert-topsky");
const create_plugin_archives_1 = require("./commands/create-plugin-archives");
const atlas_generator_1 = require("./commands/atlas-generator");
const build_airways_1 = require("./commands/build-airways");
const index_navdata_1 = require("./commands/index-navdata");
const migrate_labels_1 = require("./commands/migrate-labels");
const import_ukcp_1 = require("./commands/import-ukcp");
const import_topsky_altimetry_1 = require("./commands/import-topsky-altimetry");
const convert_tags_1 = require("./commands/convert-tags");
const push_dataset_1 = require("./commands/push-dataset");
exports.pathCommandRunners = {
    convert: convert_1.convert,
    convertSingleSCT: convert_1.convertSingleSCT,
    convertTopsky: convert_topsky_1.convertTopsky,
    importUkcp: import_ukcp_1.importUkcpCommand,
    importTopSkyAltimetry: import_topsky_altimetry_1.importTopSkyAltimetryCommand,
    index: (packagePath) => (0, indexer_1.indexer)(packagePath),
    distribute: distribute_1.distributeCommand,
    migrateLabels: migrate_labels_1.migrateLabels,
};
function buildProgram(runners = exports.pathCommandRunners) {
    const program = new commander_1.Command();
    program.version(`${version_json_1.default.version} built at ${version_json_1.default.buildTime}`).description("CLI Tool for neoradar for packaging and releasing sector files");
    program
        .command("init")
        .description("Initializes a new package environment in the given folder and output directory")
        .argument("<string>", "Path/folder in which to initialize the package")
        .option("-n, --name <string>", "Name of the package, defaults to the directory name")
        .option("-s, --namespace <string>", "The namespace to use for the package, defaults to the name, with unsafe characters made safe; a namespace given here that is not one safe folder name is refused. Choose a string that is unique to your package and does not change with package versions, for example lfff or lirr.")
        .action(async (folder, options) => {
        const packageName = options.name || path_1.default.basename(path_1.default.resolve(folder));
        try {
            await (0, init_package_1.initPackage)(folder, packageName, options.namespace);
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 1;
        }
    });
    program
        .command("convert")
        .description("Converts an SCT2 and ESE (if available) as well as EuroScope config files to the neoradar format")
        .argument("[path]", "Path to the package environment or built package, or SCT file, defaults to current directory")
        .option("--only-sct <string>", "Parse only an SCT file, and not parsing ESE or other EuroScope files", false)
        .option("--no-profiles", "Skip converting STP profiles, defaults to false")
        .option("--layer-name <string>", "Output layer file name for the converted data if using --only-sct")
        .option("--timezone <string>", "IANA zone the TopSky area schedules fold into, defaults to this machine's")
        .action((packagePath, options) => {
        if (options.onlySct) {
            runners.convertSingleSCT(packagePath || process.cwd(), options.layerName);
        }
        else {
            runners.convert(packagePath || process.cwd(), !options.profiles, options.timezone);
        }
    });
    program
        .command("topsky-convert")
        .description("Converts the TopSky data files in topsky/ to package datasets: maps, the MSA surface, the areas and the raw video blocks")
        .argument("[path]", "Path to the package environment or built package, defaults to current directory")
        .option("--only <string>", "Comma-separated stages to run: maps, msaw, areas, radars")
        .option("--timezone <string>", "IANA zone the area schedules fold into, defaults to this machine's")
        .action((packagePath, options) => {
        runners.convertTopsky(packagePath || process.cwd(), { only: options.only, timezone: options.timezone });
    });
    program
        .command("import-ukcp")
        .description("Imports the UK Controller Plugin's holds, airfields, TMAs and altimeter setting regions into data/holds.geojson and data/altimetry.json, once: " +
        "the vAcc's copy is the master after that. Facts only, from the plugin's dependency files and its API's seed data.")
        .argument("[path]", "Path to the package environment, defaults to current directory")
        .requiredOption("--dependencies <dir>", "The plugin's dependencies folder (holds.json, navaids.json, altimeter-setting-regions.json)")
        .requiredOption("--api <dir>", "A checkout of the UK Controller API, whose database/schema/mysql-schema.dump holds the seed data")
        .option("--overwrite", "Replace data/ files that already exist", false)
        .action((packagePath, options) => {
        runners.importUkcp(packagePath || process.cwd(), options.dependencies, options.api, options.overwrite);
    });
    program
        .command("import-topsky-altimetry")
        .description("Imports topsky/TopSkyAirspace.txt's QNHTL, TA_CIRCLE and TA_POLYGON lines into data/altimetry.json, once: the vAcc's copy is the master after that")
        .argument("[path]", "Path to the package environment, defaults to current directory")
        .option("--overwrite", "Replace data/altimetry.json when it already exists", false)
        .action((packagePath, options) => {
        runners.importTopSkyAltimetry(packagePath || process.cwd(), options.overwrite);
    });
    program
        .command("index")
        .description("Adds a manifest map layer for every layer file in datasets/ and datasets/maps/ that has none, named by the file's header")
        .argument("[path]", "Directory of the package environment or built package, defaults to current directory")
        .action((packagePath) => {
        runners.index(packagePath || process.cwd());
    });
    program
        .command("distribute")
        .description("Prepares the package for distribution by creating a zip file")
        .argument("[path]", "Path to the package environment or built package, defaults to current directory")
        .option("-n, --name <string>", "New package name for the distribution, defaults to the current package name")
        .option("--nv, --new-version <string>", "New version for the distribution, defaults to the current package version")
        .option("--no-indexing", "Skips the indexing step, defaults to false")
        .option("-p, --publish", `Publishes the package using the publish configuration inside config.json, then records the package release on the server with the staff token in ${push_dataset_1.STAFF_TOKEN_ENV}`, false)
        .option("--keep-deploy", "Keep the deploy directory after publishing (useful for debugging)", false)
        .option("--vacc <vacc>", "With --publish: the vAcc the release is recorded for (required)")
        .option("--server <url>", "With --publish: the server's base URL, e.g. https://server.example.org (required)")
        .option("--notes <text>", "With --publish: release notes the server keeps with the release, at most 500 characters")
        .action((packagePath, options) => {
        runners.distribute(packagePath || process.cwd(), options.name, options.newVersion, options.indexing ? false : true, options.publish, options.keepDeploy, {
            vacc: options.vacc,
            server: options.server,
            notes: options.notes,
        });
    });
    program
        .command("distribute-profiles")
        .description("Publishes only the profiles/ changes of a package over its published release of the same version: uploads the added and changed profiles/ files, " +
        "writes manifest.json with profilesRevision one higher, deletes the removed profiles/ files, purges the CDN copy and records the profiles release on the server. " +
        `It refuses when the published version is not the working copy's, when any file outside profiles/ differs from the published package, or when a profile names a map item, layer or system the package lacks. The staff token is read from ${push_dataset_1.STAFF_TOKEN_ENV} only.`)
        .argument("[path]", "Path to the package environment, defaults to current directory")
        .requiredOption("--vacc <vacc>", "The vAcc the package belongs to; its manifest URL is read from the server's vAcc package list")
        .requiredOption("--server <url>", "The server's base URL, e.g. https://server.example.org")
        .option("--notes <text>", "Release notes the server keeps with the release, at most 500 characters")
        .option("--release-only", "Upload nothing: record the release the published manifest already describes, e.g. after a refused or lost release call")
        .action(async (packagePath, options) => {
        await (0, distribute_profiles_1.distributeProfilesCommand)(packagePath || process.cwd(), options);
    });
    program
        .command("migrate-labels")
        .description("Converts every systems/*/labels.json to the labels array shape, replacing the fixed row sets (airborne unconcerned/concerned/detailed, ground default/arrival/departure/detailed/arrivalDetailed/departureDetailed). " +
        "Style variants, a ground \"#systemId\" reference and the root keys are preserved; a file already in the new shape is left untouched. JSON only, the CLI has no YAML dependency.")
        .argument("[path]", "Path to the package environment or built package, defaults to current directory")
        .option("--no-confirmation", "Skip confirmation prompt")
        .action((packagePath, options) => {
        runners.migrateLabels(packagePath || process.cwd(), options.confirmation === false);
    });
    program
        .command("convert-tags")
        .description("Converts the tag family a EuroScope screen draws into the airborne section of a labels.json. The inputs come from the profile " +
        "(.prf) a controller loads and the screen's ASR; without --asr the profile's screens are listed and one is chosen. Every item " +
        "and click function with no exact NeoRadar equivalent is asked, with the closest catalog items or click actions offered; the " +
        "answers are saved to the decisions file, so a rerun asks only what is new. A report lists every decision, every input and " +
        "everything not carried.")
        .option("--profile <file.prf>", "The EuroScope profile: its Settings lines name the Tags.txt (SettingsfileTAGS), the symbology (SettingsfileSYMBOLOGY) and the General settings (Settingsfile)")
        .option("--asr <file.asr>", "The screen's ASR: its TAGFAMILY line names the family; without it the profile's screens are offered")
        .option("--tags <file>", "Override: the Tags.txt; required without --profile")
        .option("--family <name>", "Override: the TAGFAMILY to convert, e.g. AC-TopSky; without --profile it or --asr is required")
        .option("--es-settings <file>", "Override: the General settings file (e.g. Settings/AC/AC_General.txt); without one the UK AC values are used")
        .option("--symbology <file>", "Override: the symbology file whose Datablock colours become style variants and item colours")
        .option("--into <labels.json>", "An existing labels.json: the output is a copy of it with only airborne replaced, its ground section and other keys kept as written")
        .option("--out <file>", "The output: with --into a copy of that labels.json, defaults to <family>.labels.json; without it the airborne section alone, defaults to <family>.airborne.json")
        .option("--report <file>", "The report, defaults to <family>.report.md")
        .option("--decisions <file>", "The decisions file read and written, defaults to es-tags-decisions.json")
        .option("--questions <file>", "Where open questions are written when the run cannot ask them, defaults to <family>.questions.md")
        .option("--yes", "Never ask: use the decisions file and fail, listing the open questions, if anything is undecided")
        .action((options) => {
        (0, convert_tags_1.convertTagsCommand)(options);
    });
    program
        .command("push-dataset")
        .description(`Stages a server-dataset.json on the server for a vAcc, prints the server's review of what it changes, and publishes it once the vAcc id is typed. ` +
        `The staff token is read from ${push_dataset_1.STAFF_TOKEN_ENV} only. The file is checked first (format, formatVersion, namespace, atcDataSha256, 64 MB) and nothing is sent if it fails.`)
        .argument("[path]", "The server-dataset.json to push", push_dataset_1.DEFAULT_PUSH_DATASET_PATH)
        .requiredOption("--vacc <vacc>", "The vAcc to push to; the file's namespace must name it")
        .requiredOption("--server <url>", "The server's base URL, e.g. https://server.example.org")
        .option("--stage-only", "Stage and print the review, then stop; a reviewer publishes it with --review")
        .option("--review", "Upload nothing: print the review of what is staged, then publish it once the vAcc id is typed")
        .option("--discard", "Upload nothing: discard what is staged for the vAcc")
        .action(async (artifactPath, options) => {
        await (0, push_dataset_1.pushDatasetCommand)(artifactPath, options);
    });
    program
        .command("create-plugin-archives <buildDir>")
        .description("Create .plugin archive files from plugin build output")
        .option("-o, --output <dir>", "Output directory for .plugin files")
        .option("-v, --verbose", "Enable verbose output")
        .option("--no-confirmation", "Skip confirmation prompt")
        .action((buildDir, options) => {
        (0, create_plugin_archives_1.createPluginArchives)(buildDir, options.confirmation !== false, options.output, options.verbose || false);
    });
    program
        .command("generate-symbols <inputFolder>")
        .description("Generate symbol texture atlas from PNG files in a folder")
        .option("-o, --output <dir>", "Output directory for atlas files (defaults to a folder named after the input folder with -atlas added, beside it, so convert never packs it)")
        .action(async (inputFolder, options) => {
        try {
            await (0, atlas_generator_1.generateAtlas)(inputFolder, options.output);
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 1;
        }
    });
    program
        .command("build-airways")
        .description("Build an SQLite airways database from EuroScope airway.txt and isec.txt files. " +
        "airways.db is a licensed, server-only artifact (Navigraph-derived). It must never be placed anywhere under a package's " +
        "package/ directory: `distribute` and `convert` refuse to run while one is there.")
        .argument("<navDataPath>", "Path to a directory containing airway.txt and isec.txt")
        .option("-o, --output <file>", "Output .db path, defaults to <navDataPath>/server-artifacts/airways.db. Keep this outside of package/, it is uploaded privately to the server, not shipped to end users")
        .action((navDataPath, options) => {
        (0, build_airways_1.buildAirwaysCommand)(navDataPath, options.output).catch((err) => {
            console.error(err.message);
            process.exit(1);
        });
    });
    program
        .command("index-navdata")
        .description("Add the lookup indexes (airports.icao_code, runways.airport_ident) to an open-navdata.db. " +
        "Run it on the file before it is uploaded through the hub's /admin/navdata page or placed in the client's data root; safe to run again.")
        .argument("<dbPath>", "Path to open-navdata.db")
        .action((dbPath) => {
        try {
            (0, index_navdata_1.indexNavdataCommand)(dbPath);
        }
        catch (err) {
            console.error(err.message);
            process.exit(1);
        }
    });
    return program;
}
//# sourceMappingURL=program.js.map