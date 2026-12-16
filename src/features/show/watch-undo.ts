import { recordTracking } from "./record-tracking";
import { advanceUndoRevision } from "./undo-revision";
import { undoWindowMs } from "./undo-message";
import { randomUUID } from "node:crypto";
import { and, between, eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows, watchStates } from "../../db/schema";

const prefix = "watch.undo/";
const clockKey = "watch.revision";
const previous = z.object({
  watched: z.boolean(),
  changedAt: z.string(),
  source: z.enum(["manual", "import", "crunchyroll"]),
});
const entry = z.object({ episodeId: z.number(), previous: previous.nullable() });
const receiptSchema = z.object({
  showId: z.number(),
  watched: z.boolean(),
  changedAt: z.string(),
  activity: z.string(),
  rows: z.array(entry),
  continued: z.array(entry.extend({ tab: z.string().nullable() })).optional(),
  priorActivity: z.string().optional(),
});
type Receipt = z.infer<typeof receiptSchema>;
function keyTime(time: number) {
  return String(time).padStart(13, "0");
}
function prune() {
  getDatabase()
    .delete(kv)
    .where(between(kv.key, prefix, prefix + keyTime(Date.now()) + "~"))
    .run();
}
// Allocate within the write transaction. Rapid edits, even from different processes,
// must have distinguishable revisions when their wall clock reads the same millisecond.
export function nextWatchRevision(at = Date.now()) {
  const db = getDatabase();
  const last = db.select().from(kv).where(eq(kv.key, clockKey)).get();
  const time = Math.max(at, Number(last?.value ?? 0) + 1);
  const value = String(time);
  db.insert(kv)
    .values({ key: clockKey, value })
    .onConflictDoUpdate({ target: kv.key, set: { value } })
    .run();
  return new Date(time).toISOString();
}
export function rememberWatchChange(receipt: Receipt) {
  prune();
  // Allow round-trip and loader latency in addition to the five-second toast.
  const token = keyTime(Date.now() + undoWindowMs) + "-" + randomUUID();
  getDatabase()
    .insert(kv)
    .values({ key: prefix + token, value: JSON.stringify(receipt) })
    .run();
  return token;
}
// Undo can restore the exact manual revision named by another open tab's
// receipt. Retire only that row so an older bulk Undo still covers the rest.
function retireRestoredRows(
  showId: number,
  restored: ReadonlyMap<number, string>,
  tab: string | null,
) {
  if (!restored.size) return;
  const db = getDatabase();
  const live = db
    .select()
    .from(kv)
    .where(between(kv.key, prefix, prefix + "~"))
    .all();
  for (const { key, value } of live) {
    const prior = receiptSchema.parse(JSON.parse(value));
    if (prior.showId !== showId) continue;
    const overlaps = (row: z.infer<typeof entry>) =>
      restored.get(row.episodeId) === prior.changedAt;
    const previousRows = prior.continued ?? [];
    if (!prior.rows.some(overlaps) && !previousRows.some(overlaps)) continue;
    const rows = prior.rows.filter((row) => !overlaps(row));
    const continued = [
      ...previousRows.map((row) => (overlaps(row) ? { ...row, tab } : row)),
      ...prior.rows.filter(overlaps).map((row) => ({ ...row, tab })),
    ];
    // Older versions also read these receipts. Keep their activity update a no-op.
    const changed = {
      ...prior,
      activity: prior.changedAt,
      rows,
      continued,
      priorActivity: prior.priorActivity ?? prior.activity,
    };
    db.update(kv)
      .set({ value: JSON.stringify(changed) })
      .where(eq(kv.key, key))
      .run();
  }
}
export function undoWatchChange(token: string, expectedShowId?: number, tab: string | null = null) {
  const db = getDatabase();
  return db.transaction(
    (tx) => {
      prune();
      const key = eq(kv.key, prefix + token);
      const saved = tx.select().from(kv).where(key).get();
      if (!saved) return { restored: 0, skipped: 0 };
      const receipt = receiptSchema.parse(JSON.parse(saved.value));
      if (expectedShowId !== undefined && expectedShowId !== receipt.showId)
        return { restored: 0, skipped: 0 };
      const { showId, changedAt, watched } = receipt;
      const priorMarks = new Map<number, string>();
      const applied: Receipt["rows"] = [];
      // Only a deliberate second Undo in the same serialized tab may
      // reverse the overlapping part of a freshly restored decision.
      const continued = receipt.continued ?? [];
      const earlier = continued.filter((row) => tab !== null && tab === row.tab);
      for (const row of [...receipt.rows, ...earlier]) {
        const match = and(
          eq(watchStates.episodeId, row.episodeId),
          eq(watchStates.source, "manual"),
          eq(watchStates.changedAt, changedAt),
          eq(watchStates.watched, watched),
        );
        const episode = tx
          .select({ showId: episodes.showId })
          .from(episodes)
          .where(eq(episodes.tmdbId, row.episodeId))
          .get();
        if (episode?.showId !== showId) continue;
        const result = row.previous
          ? tx.update(watchStates).set(row.previous).where(match).run()
          : tx.delete(watchStates).where(match).run();
        if (result.changes && row.previous?.source === "manual")
          priorMarks.set(row.episodeId, row.previous.changedAt);
        if (result.changes) applied.push(row);
      }
      retireRestoredRows(showId, priorMarks, tab);
      const restored = applied.length;
      const skipped = continued.length + receipt.rows.length - restored;
      if (!skipped)
        tx.update(shows)
          .set({ lastActivityAt: receipt.priorActivity ?? receipt.activity })
          .where(and(eq(shows.tmdbId, showId), eq(shows.lastActivityAt, changedAt)))
          .run();
      if (restored > 0) {
        advanceUndoRevision(showId);
        recordTracking(showId, Date.now(), {
          gesture: "undo",
          rows: applied,
          state: { watched, source: "manual", changedAt },
        });
      }
      tx.delete(kv).where(key).run();
      return { restored, skipped };
    },
    { behavior: "immediate" },
  );
}
