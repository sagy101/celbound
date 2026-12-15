import { eq, sql } from "drizzle-orm";
import { getDatabase } from "../../../db/client";
import { kv } from "../../../db/schema";
import { completionDigest, completionMarks } from "./completion";
import { firstMembership, followPrefix, followUp } from "./follow-up";
import { measurementStatus } from "./status.server";

type Reaction =
  | { kind: "added"; at: number }
  | { kind: "dismissed"; at: number }
  | { kind: "removed"; at: number }
  | { kind: "completed"; at: number; revision: number; count: number }
  | { kind: "drop"; at: number; revision: number; early: () => boolean }
  | { kind: "vote"; at: number; revision: number; choice: "up" | "down" | null };

const day = 86400000;

// Each day's receipt must survive expiry of the previous one. Attribution
// still uses just the earliest retained view and its original deadlines.
function record(tmdbId: number, reaction: Reaction, archive: boolean) {
  const db = getDatabase();
  const { at } = reaction;
  const days = reaction.kind === "vote" || reaction.kind === "completed" ? 30 : 14;
  // A successful insertion can establish a re-add from any retained publication day.
  const lookback = reaction.kind === "added" ? 89 : days + 1;
  const oldest = followPrefix + new Date(at - lookback * day).toISOString().slice(0, 10);
  const canWrite = (key: string) => archive || !key.includes("/archive/");
  const receipts = db
    .select()
    .from(kv)
    .where(sql`${kv.key} GLOB ${followPrefix + "*/" + String(tmdbId)} AND ${kv.key} >= ${oldest}`)
    .all()
    // Archive opt-out stops new reactions. A retained membership can still
    // distinguish a seasonal re-add from a first Add.
    .filter((row) => reaction.kind === "added" || canWrite(row.key))
    .map((row) => ({ key: row.key, data: followUp.parse(JSON.parse(row.value)) }));
  // A delayed writer can still establish an earlier view. Credit only on read.
  const rows = receipts.filter(
    ({ key, data }) => canWrite(key) && at >= data.seen && at <= data.seen + days * day,
  );
  if (!rows.length) return;
  // Only compute a proof for an enabled, in-window completion.
  let digest: string | undefined;
  if (reaction.kind === "completed") {
    const revision = new Date(reaction.revision).toISOString();
    const row = db.$client
      .prepare<[number, string, string, string], object>(completionMarks)
      .get(tmdbId, new Date(at).toISOString().slice(0, 10), revision, revision);
    if (!row) throw Error("Missing finishing watch");
    digest = completionDigest(row);
  }
  const earlyDrop =
    reaction.kind === "drop" && reaction.early() ? { at, revision: reaction.revision } : null;
  const readded =
    reaction.kind === "added" &&
    receipts.some(({ data }) => (firstMembership(data) ?? Infinity) <= at);
  db.transaction((tx) => {
    for (const { key, data } of rows) {
      const prior = firstMembership(data, days);
      // Keep just the proof at insertion time. Never copy an older reaction onto a repeat.
      if (readded && (prior === undefined || prior === at)) data.priorMember14 = at;
      switch (reaction.kind) {
        case "added":
        case "dismissed":
          // A tie cannot consume the first strictly later action.
          if (data[reaction.kind] === undefined || data[reaction.kind] === data.seen)
            data[reaction.kind] = at;
          break;
        case "removed":
        case "drop":
          // A removal or late drop proves membership even if Add preceded this view.
          if (earlyDrop) data.earlyDrop = earlyDrop;
          else if (prior === undefined || at < prior) data.priorMember14 = at;
          else continue;
          break;
        case "completed":
          (data.completed ??= []).push({
            at,
            revision: reaction.revision,
            count: reaction.count,
            digest,
          });
          break;
        case "vote":
          if (reaction.choice === null) {
            // The vote may predate this view. A successful Clear still proves membership.
            if (prior === undefined) data.priorMember30 = at;
            delete data.vote;
          } else data.vote = { at, revision: reaction.revision };
          break;
      }
      // Save a separate timestamp only when a replacement or Clear would erase the proof.
      if (prior !== undefined && prior < (firstMembership(data, days) ?? Infinity))
        data[days === 14 ? "priorMember14" : "priorMember30"] = prior;
      tx.update(kv)
        .set({ value: JSON.stringify(data) })
        .where(eq(kv.key, key))
        .run();
    }
  });
}

// The nested transaction rolls back partial measurements without failing
// the enclosing watch, vote or Add transaction.
export function recordReaction(tmdbId: number, reaction: Reaction) {
  const { seasonal, archive } = measurementStatus();
  if (!seasonal) return;
  try {
    record(tmdbId, reaction, archive);
  } catch {
    console.warn("Discover follow-up unavailable");
  }
}
