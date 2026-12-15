import { inWorktree } from "../src/lib/in-worktree";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { readFrozen } from "../src/features/discover/evaluation/snapshot";

export class PrivateInputError extends Error {}

export function privateInput(path: string) {
  const file = realpathSync(path);
  const info = statSync(file);
  if (inWorktree(dirname(file)) || !info.isFile() || info.nlink !== 1 || info.mode & 0o077)
    throw new PrivateInputError(
      "Use single-link owner-only inputs outside Git and Docker build directories",
    );
  return readFileSync(file, "utf8");
}

export function privateManifest(path: string) {
  return readFrozen(privateInput(path));
}
