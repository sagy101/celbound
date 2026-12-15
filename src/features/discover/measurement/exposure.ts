import { createHash } from "node:crypto";
import { and, eq, like, lt } from "drizzle-orm";
import { z } from "zod";
import type { getDatabase } from "../../../db/client";
import { followPrefix, followUp } from "./follow-up";
import { conflict, receiptKey, view, type View } from "./receipt";
import { kv } from "../../../db/schema";
import type { DiscoverCard, Ranking } from "../types";
import { measurementStatus } from "./status.server";

type Database = ReturnType<typeof getDatabase>;
const day = 86400000;
const issueKey = "discover/issue/";
const viewKey = "discover/view/";
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const list = z.array(z.strictObject({ id: z.int().positive(), tmdbId: z.int().positive() }));
const published = z.union([
  z.strictObject({
    ranking: z.enum(["local", "unavailable", "claude", "shorter"]),
    cards: list.max(6),
  }),
  z.strictObject({ ranking: z.literal("archive"), cards: list.max(50) }),
]);
export const viewInput = z.strictObject({
  issue: z.string().regex(/^\d{4}-\d\d-\d\d\/[0-9a-f]{64}$/),
  id: z.int().positive(),
  position: z.int().min(1).max(50),
  lead: z.boolean(),
  kind: z.enum(["dwell", "action"]),
});

// Store only the published list for this section. No titles, preference vectors or account identifiers.
export function registerIssue(
  db: Database,
  picks: Pick<DiscoverCard, "id" | "tmdbId">[],
  ranking: Ranking | "archive",
  now = Date.now(),
) {
  const enabled = measurementStatus();
  if (!enabled.seasonal || !picks.length) return null;
  if (ranking === "archive" && !enabled.archive) return null;
  const value = JSON.stringify(
    published.parse({ ranking, cards: picks.map(({ id, tmdbId }) => ({ id, tmdbId })) }),
  );
  const issue = dayOf(now) + "/" + createHash("sha256").update(value).digest("hex");
  db.transaction(() => {
    for (const [prefix, days] of [
      [issueKey, 1],
      [viewKey, 89],
      [followPrefix, 89],
    ] as const) {
      db.delete(kv)
        .where(and(like(kv.key, prefix + "%"), lt(kv.key, prefix + dayOf(now - days * day))))
        .run();
    }
    db.insert(kv)
      .values({ key: issueKey + issue, value })
      .onConflictDoNothing()
      .run();
  });
  return issue;
}

function earlierFollowUp(value: string, prior: number, seen: number) {
  const data = followUp.parse(JSON.parse(value));
  if (data.seen !== prior) throw Error("Mismatched follow-up");
  data.seen = seen;
  const fortnight = seen + 14 * day;
  const month = seen + 30 * day;
  if (data.priorMember14 !== undefined && data.priorMember14 > fortnight) delete data.priorMember14;
  if (data.priorMember30 !== undefined && data.priorMember30 > month) delete data.priorMember30;
  if (data.added !== undefined && data.added > fortnight) delete data.added;
  if (data.dismissed !== undefined && data.dismissed > fortnight) delete data.dismissed;
  if (data.earlyDrop && data.earlyDrop.at > fortnight) delete data.earlyDrop;
  if (data.vote && data.vote.at > month) delete data.vote;
  if (data.completed) data.completed = data.completed.filter((c) => c.at <= month);
  return JSON.stringify(data);
}

export function recordView(db: Database, input: z.infer<typeof viewInput>, now = Date.now()) {
  const enabled = measurementStatus();
  if (!enabled.seasonal) throw Error("Measurement disabled");
  const { issue, id, position, lead, kind } = viewInput.parse(input);
  const date = issue.slice(0, 10);
  if (date !== dayOf(now) && date !== dayOf(now - day)) throw Error("Issue expired");
  const row = db
    .select()
    .from(kv)
    .where(eq(kv.key, issueKey + issue))
    .get();
  if (!row) throw Error("Issue was not published");
  const { ranking, cards } = published.parse(JSON.parse(row.value));
  const archive = ranking === "archive";
  if (archive && !enabled.archive) throw Error("Archive measurement disabled");
  const card = cards.find((c) => c.id === id);
  const publishedPosition = cards.findIndex((c) => c.id === id) + 1;
  if (!card || position > publishedPosition || (lead && (archive || position !== 1)))
    throw Error("Card was not published at this position");
  const { tmdbId } = card;
  const current: View = {
    at: now,
    tmdbId,
    section: archive ? "archive" : "picks",
    position,
    lead,
    issue,
    publishedPosition,
    requested: archive || ranking === "local" ? "local" : "claude",
    served: ranking === "claude" ? "claude" : "local",
    fallback: ranking === "unavailable" || ranking === "shorter" ? ranking : null,
    kind,
  };
  const key = viewKey + receiptKey(current);
  db.transaction(
    (tx) => {
      const row = tx.select().from(kv).where(eq(kv.key, key)).get();
      if (!row) {
        tx.insert(kv)
          .values({ key, value: JSON.stringify(current) })
          .run();
        tx.insert(kv)
          .values({
            key: followPrefix + receiptKey(current),
            value: JSON.stringify({ seen: now }),
          })
          .run();
        return;
      }
      // Retain one first view per publication day. Do not credit a policy by write order.
      const prior = view.parse(JSON.parse(row.value));
      // Another writer can commit between the server timestamp and this transaction.
      if (now < prior.at) {
        tx.update(kv)
          .set({ value: JSON.stringify(current) })
          .where(eq(kv.key, key))
          .run();
        const match = eq(kv.key, followPrefix + receiptKey(current));
        const follow = tx.select().from(kv).where(match).get();
        // Receipts from before follow-up collection stay untracked.
        if (follow)
          tx.update(kv)
            .set({ value: earlierFollowUp(follow.value, prior.at, now) })
            .where(match)
            .run();
        return;
      }
      if (prior.at === now && !prior.ambiguous && conflict(prior, current)) {
        tx.update(kv)
          .set({ value: JSON.stringify({ ...prior, ambiguous: true }) })
          .where(eq(kv.key, key))
          .run();
      }
    },
    { behavior: "immediate" },
  );
}
