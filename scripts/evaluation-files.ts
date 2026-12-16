import { inWorktree } from "../src/lib/in-worktree";
import { readPrivateUtf8 } from "../src/lib/private-file";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { readFrozen } from "../src/features/discover/evaluation/snapshot";

export class PrivateInputError extends Error {}

function invalidInput() {
  return new PrivateInputError(
    "Use single-link owner-only inputs outside Git and Docker build directories",
  );
}

export function privateInput(path: string) {
  const file = realpathSync(path);
  if (inWorktree(dirname(file))) throw invalidInput();
  return readPrivateUtf8(file, invalidInput);
}

export function privateManifest(path: string) {
  return readFrozen(privateInput(path));
}
