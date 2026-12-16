import { record } from "../research/store.server";
import { recordReaction } from "../discover/measurement/record-reaction";
import { eq, like } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { getShow } from "./library";
import type { FinishChoice, FinishVote, VoteResult } from "./types";

const prefix = "show.finish/";
const stored = z.strictObject({
  choice: z.enum(["up", "down"]).nullable(),
  revision: z.int().positive(),
});

export function readFinishVote(tmdbId: number, db = getDatabase()): FinishVote {
  const row = db
    .select({ value: kv.value })
    .from(kv)
    .where(eq(kv.key, prefix + String(tmdbId)))
    .get();
  return row ? stored.parse(JSON.parse(row.value)) : { choice: null, revision: 0 };
}

export function finishVotes() {
  const rows = getDatabase()
    .select()
    .from(kv)
    .where(like(kv.key, prefix + "%"))
    .orderBy(kv.key)
    .all();
  return new Map(
    rows.map((row) => [Number(row.key.slice(prefix.length)), stored.parse(JSON.parse(row.value))]),
  );
}

export function setFinishVote(
  tmdbId: number,
  choice: FinishChoice,
  expected: number,
  addedAt?: string,
): VoteResult {
  return getDatabase().transaction(
    (tx) => {
      const show = getShow(tmdbId);
      const current = readFinishVote(tmdbId);
      if (addedAt !== undefined && (show?.addedAt !== addedAt || show.status !== "completed"))
        return { vote: current, conflict: true };
      if (show?.status !== "completed") throw new Error("Only completed shows can be rated.");
      if (current.choice === choice) return { vote: current, conflict: false };
      if (current.revision !== expected) return { vote: current, conflict: true };

      // Keep a revision after Clear so a late retry cannot resurrect the old vote.
      const at = Date.now();
      const vote = { choice, revision: Math.max(at, current.revision + 1) };
      const value = JSON.stringify(vote);
      tx.insert(kv)
        .values({ key: prefix + String(tmdbId), value })
        .onConflictDoUpdate({ target: kv.key, set: { value } })
        .run();
      record("library", () => ({
        kind: "actions",
        action: "vote",
        tmdbId,
        addedAt: show.addedAt,
        before: current,
        after: vote,
      }));
      recordReaction(tmdbId, { kind: "vote", at, ...vote });
      return { vote, conflict: false };
    },
    { behavior: "immediate" },
  );
}
export function forgetFinishVote(tmdbId: number) {
  getDatabase()
    .delete(kv)
    .where(eq(kv.key, prefix + String(tmdbId)))
    .run();
}
