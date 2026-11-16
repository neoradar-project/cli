const CLIENT_FONT_EXTENSION = /\.(ttf|otf|ttc)$/i;

export const splitFontFiles = (files: string[]): { loadable: string[]; ignored: string[] } => ({
  loadable: files.filter((file) => CLIENT_FONT_EXTENSION.test(file)),
  ignored: files.filter((file) => !CLIENT_FONT_EXTENSION.test(file)),
});

export const isClientFont = (file: string): boolean => CLIENT_FONT_EXTENSION.test(file);

export const fontAliasOf = (file: string): string => file.replace(CLIENT_FONT_EXTENSION, "");
