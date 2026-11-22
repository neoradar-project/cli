"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fontAliasOf = exports.isClientFont = exports.splitFontFiles = void 0;
const CLIENT_FONT_EXTENSION = /\.(ttf|otf|ttc)$/i;
const splitFontFiles = (files) => ({
    loadable: files.filter((file) => CLIENT_FONT_EXTENSION.test(file)),
    ignored: files.filter((file) => !CLIENT_FONT_EXTENSION.test(file)),
});
exports.splitFontFiles = splitFontFiles;
const isClientFont = (file) => CLIENT_FONT_EXTENSION.test(file);
exports.isClientFont = isClientFont;
const fontAliasOf = (file) => file.replace(CLIENT_FONT_EXTENSION, "");
exports.fontAliasOf = fontAliasOf;
//# sourceMappingURL=package-fonts.js.map