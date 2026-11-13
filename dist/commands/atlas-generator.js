"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateAtlas = exports.defaultAtlasOutput = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ora_1 = __importDefault(require("ora"));
const texturePacker = require("free-tex-packer-core");
const findPngFiles = (dir, baseDir = dir, relativePath = "") => {
    const files = [];
    const items = fs_1.default.readdirSync(dir);
    for (const item of items) {
        const fullPath = path_1.default.join(dir, item);
        const stat = fs_1.default.statSync(fullPath);
        if (stat.isDirectory()) {
            // Recursively search subdirectories
            const newRelativePath = relativePath ? path_1.default.join(relativePath, item) : item;
            files.push(...findPngFiles(fullPath, baseDir, newRelativePath));
        }
        else if (path_1.default.extname(item).toLowerCase() === ".png") {
            const relativePngPath = relativePath ? path_1.default.join(relativePath, item) : item;
            files.push({
                path: relativePngPath,
                fullPath: fullPath,
            });
        }
    }
    return files;
};
// A sibling of the input folder: an output inside it would be packed as a frame the next time it is read.
const defaultAtlasOutput = (inputFolder) => {
    const resolvedInputPath = path_1.default.resolve(inputFolder);
    return path_1.default.join(path_1.default.dirname(resolvedInputPath), `${path_1.default.basename(resolvedInputPath)}-atlas`);
};
exports.defaultAtlasOutput = defaultAtlasOutput;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND_CHUNK = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
// The packer logs an unreadable image and carries on without it, or never calls back, so each file is checked first.
const pngProblem = (contents) => {
    if (contents.length < PNG_SIGNATURE.length + PNG_IEND_CHUNK.length || !contents.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        return "it is not a PNG file";
    }
    if (contents.toString("ascii", 12, 16) !== "IHDR")
        return "it has no PNG header chunk";
    if (!contents.subarray(contents.length - PNG_IEND_CHUNK.length).equals(PNG_IEND_CHUNK))
        return "it is truncated";
    return undefined;
};
const frameCount = (files) => files
    .filter((file) => file.name.endsWith(".json"))
    .reduce((total, file) => total + Object.keys(JSON.parse(file.buffer.toString("utf-8")).frames ?? {}).length, 0);
const packImages = (images, options) => new Promise((resolve, reject) => {
    texturePacker(images, options, (files, error) => {
        if (error || !files) {
            reject(error instanceof Error ? error : new Error(`the packer failed: ${String(error)}`));
            return;
        }
        resolve(files);
    });
});
/** Writes the atlas, and rejects with the reason when the input or the packer fails; nothing is written then. */
const generateAtlas = async (inputFolder, outputFolder) => {
    const resolvedInputPath = path_1.default.resolve(inputFolder);
    const resolvedOutputPath = outputFolder ? path_1.default.resolve(outputFolder) : (0, exports.defaultAtlasOutput)(inputFolder);
    if (!fs_1.default.existsSync(resolvedInputPath)) {
        throw new Error(`Input folder does not exist: ${resolvedInputPath}`);
    }
    if (!fs_1.default.statSync(resolvedInputPath).isDirectory()) {
        throw new Error(`Input path is not a directory: ${resolvedInputPath}`);
    }
    const spinner = (0, ora_1.default)("Scanning for PNG files...").start();
    try {
        const pngFileData = findPngFiles(resolvedInputPath);
        if (pngFileData.length === 0) {
            throw new Error(`No PNG files found in the input folder: ${resolvedInputPath}`);
        }
        spinner.text = `Found ${pngFileData.length} PNG files, preparing for packing...`;
        const images = pngFileData.map(({ path: relativePath, fullPath }) => ({
            path: relativePath,
            contents: fs_1.default.readFileSync(fullPath),
        }));
        const unreadable = images.flatMap((image) => {
            const problem = pngProblem(image.contents);
            return problem ? [`${image.path}: ${problem}`] : [];
        });
        if (unreadable.length > 0) {
            throw new Error(`Cannot pack ${unreadable.length} unreadable image(s), nothing was written: ${unreadable.join("; ")}`);
        }
        spinner.text = "Generating texture atlas...";
        const options = {
            textureName: "symbols",
            width: 3012,
            height: 3012,
            fixedSize: false,
            removeFileExtension: true,
            prependFolderName: true,
            base64Export: false,
            tinify: false,
            scale: 1,
            exporter: "Pixi",
            powerOfTwo: false,
            padding: 0,
            extrude: 0,
            allowRotation: false,
            allowTrim: false,
            alphaThreshold: 0,
            detectIdentical: false,
            packer: "MaxRectsPacker",
            packerMethod: "Smart",
        };
        const files = await packImages(images, options);
        const packed = frameCount(files);
        if (packed !== images.length) {
            throw new Error(`The packer placed ${packed} of ${images.length} images, nothing was written.`);
        }
        fs_1.default.mkdirSync(resolvedOutputPath, { recursive: true });
        spinner.text = "Writing atlas files...";
        for (const file of files) {
            const outputPath = path_1.default.resolve(resolvedOutputPath, file.name);
            console.log(`Writing ${outputPath}`);
            fs_1.default.writeFileSync(outputPath, file.buffer);
        }
        spinner.succeed(`Atlas generation completed! ${files.length} files written to ${resolvedOutputPath}`);
        console.log(`Generated the texture atlas from ${images.length} PNG files`);
        console.log(`Input folder: ${resolvedInputPath}`);
        console.log(`Output folder: ${resolvedOutputPath}`);
    }
    catch (error) {
        spinner.fail("Atlas generation failed");
        throw error;
    }
};
exports.generateAtlas = generateAtlas;
//# sourceMappingURL=atlas-generator.js.map