// Mirrors the client's PackagePathSafety.IsSafeSegment (Windows' file-name rules, the strictest of its platforms).
const INVALID_FILE_NAME_CHARACTERS = /[\x00-\x1f"<>|:*?\x5c/]/;

// True when the value is usable as exactly one file or folder name.
export function isSafeSegment(value: string | null | undefined): boolean {
  if (value === null || value === undefined || value.trim() === "") return false;
  if (value.startsWith(".")) return false;
  if (INVALID_FILE_NAME_CHARACTERS.test(value)) return false;
  if (value.endsWith(".") || value.endsWith(" ")) return false;
  if (value.toLowerCase().endsWith(".app")) return false;
  return true;
}

// A lower-case safe segment made from free text, or undefined when nothing safe remains.
export function sanitiseSegment(value: string): string | undefined {
  let result = value.toLowerCase().replace(/[\s\x00-\x1f"<>|:*?\x5c/]+/g, "_");
  for (let previous = ""; previous !== result; ) {
    previous = result;
    result = result.replace(/\.app$/, "").replace(/^[._]+/, "").replace(/[._]+$/, "");
  }
  return isSafeSegment(result) ? result : undefined;
}

export function assertSafeNamespace(value: string, field: string): void {
  if (isSafeSegment(value)) return;
  throw new Error(
    `${field} "${value}" must be one safe folder name: no slash, backslash, colon or other Windows-reserved character, no leading dot, no trailing dot or space, and not ending in .app`
  );
}
