import { completionDigest, completionMarks } from "./completion.ts";
import { singleMark } from "../../show/single-mark.ts";
import { z } from "zod";
import type { DatabaseSync } from "node:sqlite";
import { receiptKey, type View } from "./receipt.ts";

export const followPrefix = "discover/follow/";
const day = 86400000;

const instant = z.int().nonnegative().max(8640000000000000);
const action = z.strictObject({ at: instant, revision: instant });
export const followUp = z.strictObject({
  seen: instant,
  priorMember14: instant.optional(),
  priorMember30: instant.optional(),
  added: instant.optional(),
  dismissed: instant.optional(),
  earlyDrop: action.optional(),
  completed: z
    .array(action.extend({ count: z.int().positive(), digest: z.hash("sha256").optional() }))
    .optional(),
  vote: action.optional(),
});

// A reaction can lose credit while still proving the series was in the library.
// Read the original fields too so existing receipts need no migration.
export function firstMembership(f: z.infer<typeof followUp>, days?: 14 | 30) {
  let first = Infinity;
  if (days !== 30)
    first = Math.min(f.priorMember14 ?? Infinity, f.added ?? Infinity, f.earlyDrop?.at ?? Infinity);
  if (days !== 14) {
    first = Math.min(first, f.priorMember30 ?? Infinity, f.vote?.at ?? Infinity);
    for (const close of f.completed ?? []) first = Math.min(first, close.at);
  }
  return first === Infinity ? undefined : first;
}

const storedVote = z.strictObject({
  choice: z.enum(["up", "down"]).nullable(),
  revision: instant,
});
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function feedbackFor(db: DatabaseSync, asOf: number) {
  const read = db.prepare("SELECT value FROM kv WHERE key = ?");
  const retained = db.prepare(completionMarks);
  const completedShow = db.prepare(`
    SELECT 1 FROM show s JOIN episode e ON s.tmdb_id=e.show_id
    LEFT JOIN watch_state w ON w.episode_id=e.tmdb_id
    WHERE s.tmdb_id=? AND s.manual_status IS NULL AND s.tmdb_status IN ('Ended','Canceled')
      AND e.active=1 AND e.season_number>0 AND e.air_date<=?
    GROUP BY s.tmdb_id HAVING COUNT(*)=SUM(COALESCE(w.watched,0))
  `);
  function activeVote(id: number, revision?: number) {
    if (revision === undefined || !completedShow.get(id, date(asOf))) return null;
    const row = read.get("show.finish/" + String(id));
    if (!row) return null;
    const vote = storedVote.parse(JSON.parse(z.string().parse(row.value)));
    return vote.revision === revision ? vote.choice : null;
  }
  return (view: View) => {
    const { at, tmdbId } = view;
    const id = String(tmdbId);
    const row = read.get(followPrefix + receiptKey(view));
    if (!row) return null;
    const f = followUp.parse(JSON.parse(z.string().parse(row.value)));
    if (f.seen !== at) throw Error("Mismatched follow-up");
    function verify(time: number | undefined, days: number) {
      if (time !== undefined && (time < at || time > asOf || time > at + days * day))
        throw Error("Invalid follow-up date");
    }
    verify(f.priorMember14, 14);
    verify(f.priorMember30, 30);
    verify(f.added, 14);
    verify(f.dismissed, 14);
    verify(f.earlyDrop?.at, 14);
    verify(f.vote?.at, 30);
    for (const close of f.completed ?? []) verify(close.at, 30);
    // Actions in the first view's millisecond have no reliable order.
    const completed = f.completed?.some((close) => {
      // Legacy counts alone cannot identify which watches survived.
      if (close.at === at || !close.digest) return false;
      const revision = new Date(close.revision).toISOString();
      const row = retained.get(tmdbId, date(close.at), revision, revision);
      return (
        singleMark.safeParse(read.get("watch.single/" + revision)?.value).success &&
        row !== undefined &&
        completionDigest(row) === close.digest
      );
    });
    return {
      mature14: asOf >= at + 14 * day,
      mature30: asOf >= at + 30 * day,
      memberAt: firstMembership(f),
      // Only the insertion can save a 14-day proof tied with Add. A vote or
      // Clear at the same instant might instead follow an ordinary first Add.
      readded: f.added !== undefined && f.priorMember14 === f.added,
      addedAt: f.added === at ? undefined : f.added,
      dismissed: f.dismissed !== undefined && f.dismissed > at,
      earlyDrop:
        f.earlyDrop !== undefined &&
        f.earlyDrop.at > at &&
        read.get("watch.drop/" + id)?.value === new Date(f.earlyDrop.revision).toISOString(),
      completed,
      unverified: !completed && f.completed?.some((c) => c.at > at && !c.digest),
      vote: f.vote?.at === at ? null : activeVote(tmdbId, f.vote?.revision),
    };
  };
}
export type Feedback = ReturnType<ReturnType<typeof feedbackFor>>;

export function feedbackSummary(rows: { feedback: Feedback }[]) {
  const tracked = rows.flatMap((row) => (row.feedback ? [row.feedback] : []));
  const fortnight = tracked.filter((f) => f.mature14);
  const month = tracked.filter((f) => f.mature30);
  return {
    tracked: tracked.length,
    mature14: fortnight.length,
    adds14: fortnight.filter((f) => f.addedAt !== undefined).length,
    dismissals14: fortnight.filter((f) => f.dismissed).length,
    earlyDrops14: fortnight.filter((f) => f.earlyDrop).length,
    mature30: month.length,
    unverifiedCompletions30: month.filter((f) => f.unverified).length,
    completions30: month.filter((f) => f.completed).length,
    positive30: month.filter((f) => f.vote === "up").length,
    negative30: month.filter((f) => f.vote === "down").length,
  };
}
