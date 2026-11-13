import fs from "fs";
import path from "path";
import ora from "ora";

const texturePacker = require("free-tex-packer-core");

const findPngFiles = (dir: string, baseDir: string = dir, relativePath: string = ""): Array<{ path: string; fullPath: string }> => {
  const files: Array<{ path: string; fullPath: string }> = [];
  const items = fs.readdirSync(dir);

  for (const item of items) {
    const fullPath = path.join(dir, item);
    const stat = fs.statSync(fullPath);

    if (stat.isDirectory()) {
      // Recursively search subdirectories
      const newRelativePath = relativePath ? path.join(relativePath, item) : item;
      files.push(...findPngFiles(fullPath, baseDir, newRelativePath));
    } else if (path.extname(item).toLowerCase() === ".png") {
      const relativePngPath = relativePath ? path.join(relativePath, item) : item;
      files.push({
        path: relativePngPath,
        fullPath: fullPath,
      });
    }
  }

  return files;
};

// A sibling of the input folder: an output inside it would be packed as a frame the next time it is read.
export const defaultAtlasOutput = (inputFolder: string): string => {
  const resolvedInputPath = path.resolve(inputFolder);
  return path.join(path.dirname(resolvedInputPath), `${path.basename(resolvedInputPath)}-atlas`);
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND_CHUNK = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

// The packer logs an unreadable image and carries on without it, or never calls back, so each file is checked first.
const pngProblem = (contents: Buffer): string | undefined => {
  if (contents.length < PNG_SIGNATURE.length + PNG_IEND_CHUNK.length || !contents.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return "it is not a PNG file";
  }
  if (contents.toString("ascii", 12, 16) !== "IHDR") return "it has no PNG header chunk";
  if (!contents.subarray(contents.length - PNG_IEND_CHUNK.length).equals(PNG_IEND_CHUNK)) return "it is truncated";
  return undefined;
};

const frameCount = (files: Array<{ name: string; buffer: Buffer }>): number =>
  files
    .filter((file) => file.name.endsWith(".json"))
    .reduce((total, file) => total + Object.keys(JSON.parse(file.buffer.toString("utf-8")).frames ?? {}).length, 0);

const packImages = (images: Array<{ path: string; contents: Buffer }>, options: object): Promise<Array<{ name: string; buffer: Buffer }>> =>
  new Promise((resolve, reject) => {
    texturePacker(images, options, (files: Array<{ name: string; buffer: Buffer }> | undefined, error: unknown) => {
      if (error || !files) {
        reject(error instanceof Error ? error : new Error(`the packer failed: ${String(error)}`));
        return;
      }
      resolve(files);
    });
  });

/** Writes the atlas, and rejects with the reason when the input or the packer fails; nothing is written then. */
export const generateAtlas = async (inputFolder: string, outputFolder?: string): Promise<void> => {
  const resolvedInputPath = path.resolve(inputFolder);
  const resolvedOutputPath = outputFolder ? path.resolve(outputFolder) : defaultAtlasOutput(inputFolder);

  if (!fs.existsSync(resolvedInputPath)) {
    throw new Error(`Input folder does not exist: ${resolvedInputPath}`);
  }

  if (!fs.statSync(resolvedInputPath).isDirectory()) {
    throw new Error(`Input path is not a directory: ${resolvedInputPath}`);
  }

  const spinner = ora("Scanning for PNG files...").start();

  try {
    const pngFileData = findPngFiles(resolvedInputPath);

    if (pngFileData.length === 0) {
      throw new Error(`No PNG files found in the input folder: ${resolvedInputPath}`);
    }

    spinner.text = `Found ${pngFileData.length} PNG files, preparing for packing...`;

    const images = pngFileData.map(({ path: relativePath, fullPath }) => ({
      path: relativePath,
      contents: fs.readFileSync(fullPath),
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

    fs.mkdirSync(resolvedOutputPath, { recursive: true });

    spinner.text = "Writing atlas files...";

    for (const file of files) {
      const outputPath = path.resolve(resolvedOutputPath, file.name);
      console.log(`Writing ${outputPath}`);
      fs.writeFileSync(outputPath, file.buffer);
    }

    spinner.succeed(`Atlas generation completed! ${files.length} files written to ${resolvedOutputPath}`);
    console.log(`Generated the texture atlas from ${images.length} PNG files`);
    console.log(`Input folder: ${resolvedInputPath}`);
    console.log(`Output folder: ${resolvedOutputPath}`);
  } catch (error) {
    spinner.fail("Atlas generation failed");
    throw error;
  }
};
