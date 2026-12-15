import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inWorktree } from "../src/lib/in-worktree";
import { pilotLimit } from "../src/features/discover/evaluation/pilot";
import { freeze, readFrozen, type Frozen } from "../src/features/discover/evaluation/snapshot";
import { pilotDirectory, readPilotFile } from "../src/features/discover/evaluation/pilot-store";

// The earlier pilot assembly establishes eligibility, identity and chronology.
// Retain the entire development digest, even when only the last edition changes.
export function adaptiveSample(source: Frozen, directory: string, verify: boolean) {
  if (source.cases.length !== pilotLimit) throw Error("Complete the development sample first");
  const sample = freeze(source.cases.slice(0, 5));
  const receipt = { rule: "first-five-v1", development: source.sha256, sample: sample.sha256 };
  const root = join(realpathSync(dirname(directory)), basename(directory));
  if (inWorktree(root))
    throw Error("Keep adaptive samples outside Git and Docker build directories");
  const selection = join(root, "selection.json");
  const manifest = join(root, "manifest.json");
  if (verify) {
    if (
      pilotDirectory(root) !== root ||
      !isDeepStrictEqual(JSON.parse(readPilotFile(selection)), receipt) ||
      readFrozen(readPilotFile(manifest)).sha256 !== sample.sha256
    )
      throw Error("Cannot verify the private adaptive sample");
  } else {
    mkdirSync(root, { mode: 0o700 });
    const exclusive = { mode: 0o600, flag: "wx", flush: true };
    writeFileSync(selection, JSON.stringify(receipt) + "\n", exclusive);
    writeFileSync(manifest, JSON.stringify(sample) + "\n", exclusive);
  }
  return { included: source.cases.length, selected: sample.cases.length };
}
