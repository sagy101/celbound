import { mkdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { inWorktree } from "../src/lib/in-worktree";
import { anthropicComparison, ComparisonError } from "./anthropic-comparison";

export type StudyHold = (directory: string, maximum: number) => void;

export function comparisonKey(credential: string | undefined) {
  const key = credential?.trim();
  if (!key) throw new ComparisonError("Missing Claude_API_KEY.");
  return key;
}

export function outsideGit(parent: string) {
  const location = realpathSync(parent);
  if (inWorktree(location))
    throw new ComparisonError("Keep private files outside Git and Docker build directories.");
  return location;
}

export function privateRun(target: string, key: string, send: typeof fetch, hold?: StudyHold) {
  const out = join(outsideGit(dirname(target)), basename(target));
  mkdirSync(out, { mode: 0o700 });
  const save = (name: string, data: object) => {
    writeFileSync(join(out, name + ".json"), JSON.stringify(data) + "\n", {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
  };
  const { provider, measurements } = anthropicComparison(key, send);
  if (hold)
    provider.reserveBudget = (maximum) => {
      hold(out, maximum);
    };
  return { out, provider, measurements, reservation: join(out, "reservation.json"), save };
}

// Fixed fictional pilots share the operator controls. Each study still owns
// its schedule, preflight, spending ceiling and recording shape.
export function pilotRun(
  args: string[],
  modes: readonly [string, ...string[]],
  credential: string | undefined,
  send: typeof fetch,
  hold?: StudyHold,
) {
  const [command, , target] = z
    .tuple([
      z.enum(modes),
      z.literal("--out"),
      z.string().min(1),
      z.literal("--max-usd"),
      z.literal("0.10"),
    ])
    .parse(args);
  const { out, provider, measurements, reservation, save } = privateRun(
    target,
    comparisonKey(credential),
    send,
    hold,
  );
  // Keep reconciled draws after interruption. Remove the journal only
  // after both final files have been written exclusively and flushed.
  const journal = join(out, "partial.jsonl");
  let first = true;
  function checkpoint(row: object) {
    writeFileSync(journal, JSON.stringify(row) + "\n", {
      mode: 0o600,
      flag: first ? "wx" : "a",
      flush: true,
    });
    first = false;
  }
  function complete(recording: object, summary: object) {
    save("recording", recording);
    save("summary", summary);
    unlinkSync(journal);
  }
  return { command, out, provider, measurements, reservation, checkpoint, complete };
}
