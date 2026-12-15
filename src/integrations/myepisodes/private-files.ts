import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from "node:path";
import { inWorktree } from "../../lib/in-worktree.ts";
import type { getSnapshot } from "./snapshot.ts";

export function readPrivateKey(filename: string) {
  const fd = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      (info.mode & 0o077) !== 0 ||
      (process.getuid && info.uid !== process.getuid())
    )
      throw new Error("MyEpisodes key must be an owner-only regular file (chmod 600)");
    if (info.size > 4096) throw new Error("Invalid MyEpisodes key file");
    const key = readFileSync(fd, "utf8").trim();
    if (!/^myeps_[A-Za-z0-9._~+/=-]+$/.test(key)) throw new Error("Invalid MyEpisodes key file");
    return key;
  } finally {
    closeSync(fd);
  }
}
export function outputDirectory(path: string) {
  const target = join(realpathSync(dirname(resolve(path))), basename(resolve(path)));
  if (inWorktree(dirname(target)))
    throw Error("Choose an output directory outside Git and Docker build directories");
  // Source archives may have no Git metadata. Keep their original guard too.
  const root = realpathSync(join(import.meta.dirname, "../../.."));
  const rel = relative(root, target);
  if (!(rel.startsWith(".." + sep) || rel === ".." || isAbsolute(rel)))
    throw new Error("Choose an output directory outside the Celbound repository");
  if (existsSync(target)) throw new Error("Snapshot output directory already exists");
  return target;
}
export function publishSnapshot(path: string, snapshot: Awaited<ReturnType<typeof getSnapshot>>) {
  // Recheck after the network reads, before staging any personal files.
  const out = outputDirectory(path);
  const stage = mkdtempSync(join(dirname(out), ".tracktv-snapshot-"));
  try {
    const write = (filename: string, data: string) => {
      writeFileSync(join(stage, filename), data, { mode: 0o600, flag: "wx" });
    };
    write("reconciliation.json", JSON.stringify(snapshot.report, null, 2) + "\n");
    if (snapshot.showsCsv !== null && snapshot.episodesCsv !== null) {
      write("shows.csv", snapshot.showsCsv);
      write("episodes.csv", snapshot.episodesCsv);
    }
    // Reserve the name exclusively before publishing the complete private directory atomically.
    mkdirSync(out, { mode: 0o700 });
    try {
      renameSync(stage, out);
    } catch (error) {
      rmdirSync(out);
      throw error;
    }
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
}
