import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Arm } from "../src/features/discover/evaluation/budget";
import { pilotDirectory } from "../src/features/discover/evaluation/pilot-store";
import { digest } from "../src/features/discover/evaluation/snapshot";

const header = z.object({
  accounting: z.object({ attempts: z.int().positive(), reservedNanoUsd: z.int().positive() }),
  variants: z.array(z.object({ fingerprint: z.hash("sha256") })),
});

// Check the descriptor we read. A receipt linked from another directory
// cannot establish that these files came from one private capture.
function readEvidence(path: string) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & 0o077)
      throw Error("Expected private capture evidence");
    return readFileSync(file, "utf8");
  } finally {
    closeSync(file);
  }
}

function captureFiles(directory: string) {
  const root = pilotDirectory(resolve(directory));
  if (root !== resolve(directory) || readdirSync(root).includes("partial.jsonl"))
    throw Error("Expected a complete private capture");
  return (name: string, format: "object" | "array" = "object") => {
    const schema = format === "array" ? z.array(z.json()) : z.record(z.string(), z.json());
    return schema.parse(JSON.parse(readEvidence(join(root, name + ".json"))));
  };
}

export function readPilotRun(directory: string, kind: "order" | "story") {
  const load = captureFiles(directory);
  return {
    reservation: load("reservation"),
    summary: load("summary"),
    recording: load("recording", kind === "story" ? "array" : "object"),
  };
}

export function readPairedRun(directory: string, incumbent: Arm, challenger: Arm) {
  const load = captureFiles(directory);
  const summary = load("summary");
  const { accounting, variants } = header.parse(summary);
  // The reservation covers every policy in capture order, even when the
  // report selects two in reverse. pairedReport validates the actual draws.
  const hash = digest(variants.map((variant) => variant.fingerprint));
  if (!isDeepStrictEqual(load("reservation"), { hash, ...accounting }))
    throw Error("Reservation does not match the capture");
  const policy = (arm: Arm) => ({
    arm,
    receipt: load(arm + ".receipt"),
    recorded: load(arm + ".recording"),
  });
  return { incumbent: policy(incumbent), challenger: policy(challenger), summary };
}
