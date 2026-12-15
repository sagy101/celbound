import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { publicationTime } from "./snapshot";
import { inWorktree } from "../../../lib/in-worktree";
import {
  advanceWindow,
  blockedName,
  maxWindowBytes,
  pendingName,
  readWindow,
  readCapture,
  windowName,
  type Publication,
} from "./pilot-window";

export function pilotDirectory(directory: string) {
  const root = realpathSync(directory);
  const info = statSync(root);
  if (
    !isAbsolute(directory) ||
    !info.isDirectory() ||
    info.mode & 0o077 ||
    info.uid !== process.getuid?.() ||
    inWorktree(root)
  )
    throw Error("Private pilot directory required");
  return root;
}

export function readPilotFile(path: string, limit?: number) {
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
      throw Error("Expected a private pilot file");
    return readFileSync(file, "utf8");
  } finally {
    closeSync(file);
  }
}

const priorName = "case-prior.json";

function restore(root: string, index = windowName) {
  const names = readdirSync(root).filter((name) => name !== pendingName);
  if (!names.length) return undefined;
  if (!names.includes(index)) throw Error("Missing pilot window");
  return readWindow(
    readPilotFile(join(root, index), maxWindowBytes),
    names.filter((name) => name !== index),
  );
}

// Once a window is full, later visits cannot change it. Do this check before
// acquiring a claim so two later readers cannot invalidate a completed set.
function afterWindow(root: string, at: number) {
  const names = readdirSync(root);
  if (names.length < 21) return false;
  const checking = names.includes(pendingName) && names.includes(priorName);
  if (!checking && !names.includes(windowName)) return false;
  const latest = restore(root, checking ? priorName : windowName);
  return latest?.files.length === 20 && at > latest.at;
}

// The interrupted visitor and the successful writer can finish in either order.
// Both leave the failure marker in place and retire any assembled index.
function withdrawBlockedIndex(root: string) {
  if (readdirSync(root).includes(blockedName)) rmSync(join(root, windowName), { force: true });
}

function markIncomplete(root: string) {
  if (!readdirSync(root).includes(blockedName))
    writeFileSync(join(root, blockedName), "{}\n", { flag: "wx", mode: 0o600, flush: true });
  withdrawBlockedIndex(root);
}

// A failed replay cannot provide mappings for an eligible publication.
export function withholdPilot(directory: string, at: number) {
  const root = pilotDirectory(directory);
  if (!afterWindow(root, at)) markIncomplete(root);
}

function reserve(root: string) {
  try {
    return openSync(join(root, pendingName), "wx", 0o600);
  } catch (error) {
    // Another publisher will rename its own claim. Keep an independent signal
    // that it could not account for the overlapping publication.
    if (error instanceof Error && "code" in error && error.code === "EEXIST") markIncomplete(root);
    throw error;
  }
}

// Take the prior index out of service while checking a new publication.
// A crash or contradiction leaves no usable index alongside the raw cases.
export function storePilot(directory: string, publication: Publication) {
  const root = pilotDirectory(directory);
  if (!/^[a-f0-9]{64}$/.test(publication.key)) throw Error("Invalid pilot key");
  const snapshot = publication.saved.cases[0];
  if (snapshot && afterWindow(root, publicationTime(snapshot))) return;
  const index = join(root, windowName);
  const pending = join(root, pendingName);
  const file = reserve(root);
  try {
    const previous = restore(root);
    const prior = join(root, priorName);
    if (previous) renameSync(index, prior);
    const path = join(root, "case-" + publication.key + ".json");
    const next = advanceWindow(previous, publication, () => readCapture(readPilotFile(path)));
    if (!next) {
      renameSync(prior, index);
      unlinkSync(pending);
      withdrawBlockedIndex(root);
      return;
    }
    if (next.fresh || next.replace) {
      const target = next.replace ? join(root, "case-tied.json") : path;
      writeFileSync(target, JSON.stringify({ capture: publication.saved }) + "\n", {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
      if (next.replace) renameSync(target, path);
    }
    writeFileSync(file, next.contents);
    fsyncSync(file);
    if (previous) unlinkSync(prior);
    renameSync(pending, index);
    withdrawBlockedIndex(root);
  } finally {
    closeSync(file);
  }
}
