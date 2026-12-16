import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";

// Callers decide whether to resolve aliases. Check and read the same open file.
export function readPrivateUtf8(path: string, invalid: () => Error, limit?: number) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.uid !== process.getuid?.() ||
      info.mode & 0o077 ||
      (limit !== undefined && info.size > limit)
    )
      throw invalid();
    return readFileSync(file, "utf8");
  } finally {
    closeSync(file);
  }
}
