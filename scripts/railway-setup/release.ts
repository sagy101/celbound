import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isRelease } from "../../src/features/updates/releases.ts";
import { z } from "zod";

function git(root: string, ...args: string[]) {
  const result = spawnSync("git", ["--no-pager", ...args], {
    cwd: root,
    timeout: 30000,
    encoding: "utf8",
  });
  if (result.status !== 0) throw Error("Use a clean Git checkout of a reviewed release tag.");
  return result.stdout.trim();
}
export function identify(root: string) {
  git(root, "diff", "--quiet", "HEAD", "--");
  const source = git(root, "rev-parse", "HEAD");
  const tags = git(root, "tag", "--points-at", source).split("\n").filter(isRelease);
  const [version] = tags;
  if (!version || tags.length !== 1 || !/^[0-9a-f]{40}$/.test(source))
    throw Error("Check out exactly one reviewed Celbound release tag before setup.");
  return { source, version };
}

export async function withRelease<T>(
  root: string,
  source: string,
  run: (directory: string) => Promise<T>,
) {
  const temp = mkdtempSync(join(tmpdir(), "celbound-upload-"));
  try {
    const file = join(temp, "source.tar"),
      directory = join(temp, "source");
    mkdirSync(directory);
    git(root, "archive", "--format=tar", "--output=" + file, source);
    if (spawnSync("tar", ["-xf", file, "-C", directory], { timeout: 30000 }).status !== 0)
      throw Error("Could not extract the pinned release.");
    for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
      if (
        entry.isSymbolicLink() ||
        (entry.name !== ".env.example" &&
          join(entry.parentPath, entry.name) !==
            join(directory, "tests/fixtures/tmdb/providers.json") &&
          /^(?:\.env(?:\..*)?|owner-.*\.txt|.*\.(?:db|sqlite3?)(?:-.*)?|shows\.csv|episodes\.csv|reconciliation\.json|railway\.env|install\.json|providers\.json)$/.test(
            entry.name,
          ))
      )
        throw Error("Release contains a link or private output. Refusing upload.");
    }
    return await run(directory);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function healthy(url: string, version: string, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await sleep(5000);
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
      if (response.status === 200) {
        const schema = z.object({ status: z.literal("ok"), version: z.literal(version) });
        if (schema.safeParse(await response.json()).success) return true;
      }
    } catch (error) {
      // DNS, TLS and the router can still be starting. A deadline always fails closed.
      if (!(
        error instanceof TypeError ||
        error instanceof SyntaxError ||
        error instanceof DOMException
      ))
        throw error;
    }
  }
  return false;
}
