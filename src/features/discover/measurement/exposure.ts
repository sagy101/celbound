import { createHash, randomUUID } from "node:crypto";
import { and, eq, like, lt } from "drizzle-orm";
import { z } from "zod";
import type { getDatabase } from "../../../db/client";
import { followPrefix, followUp } from "./follow-up";
import { conflict, receiptKey, view, type View } from "./receipt";
import { kv } from "../../../db/schema";
import { published, sectionName, slots, spreadContext, type Card } from "./publication";
import type { Ranking } from "../types";
import { spreadSize } from "../themes";
import {
  seasonSpread,
  trailerInteractions,
  type ExposureEvent,
} from "../../research/exposure-event";
import { interval, record, researchGap } from "../../research/store.server";

type Database = ReturnType<typeof getDatabase>;
const day = 86400000;
const issueKey = "discover/issue/";
const viewKey = "discover/view/";
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
interface Delivery {
  expected: string | null;
  publication?: string;
  sequels?: Card[];
  upcoming?: Card[];
  categoryPicks?: Card[];
}
const token = z.string().regex(/^\d{4}-\d\d-\d\d\/[0-9a-f]{64}$/);
const roster = z.strictObject({
  issue: token,
  section: sectionName,
  ids: z.array(z.int().positive()),
  limit: z.int().positive().nullable(),
  filtered: z.boolean(),
  lead: z.boolean(),
  spread: seasonSpread.optional(),
  kind: z.enum(["surfaced", "revealed", "revised"]),
});
export type Roster = Omit<z.infer<typeof roster>, "issue">;
export const viewInput = z.union([
  roster,
  z.strictObject({
    issue: token,
    id: z.int().positive(),
    position: z.int().positive(),
    lead: z.boolean(),
    kind: z.enum(["dwell", "action", "preview", "browse", ...trailerInteractions, "explanation"]),
    section: z.enum(["sequels", "upcoming"]).optional(),
    spread: seasonSpread.optional(),
  }),
]);

// The same cards can be delivered twice in a day. Bind the receipt to the
// publication and its consent period, keeping both UUIDs on the server.
export function registerIssue(
  db: Database,
  picks: Card[],
  ranking: Ranking | "archive",
  now = Date.now(),
  delivery?: Delivery,
) {
  const archive = ranking === "archive";
  const scope = archive ? "archive" : "seasonal";
  const extras = delivery?.categoryPicks ?? [];
  const sections = {
    picks: archive
      ? []
      : [
          ...slots(picks, ranking === "claude"),
          ...slots(extras).map((slot) => ({
            ...slot,
            categoryOnly: true as const,
            localFill: true as const,
          })),
        ],
    archive: archive ? slots(picks) : [],
    sequels: archive ? [] : slots(delivery?.sequels ?? []),
    upcoming: archive ? [] : slots(delivery?.upcoming ?? []),
  };
  if (!Object.values(sections).some((cards) => cards.length)) return null;
  return db.transaction(
    () => {
      const period = interval(scope, db);
      if (!period || (delivery && period !== delivery.expected)) return null;
      const publication = delivery?.publication ?? randomUUID();
      const value = JSON.stringify(
        published.parse({
          period,
          publication,
          ranking,
          ...sections,
          ...(archive
            ? {
                archiveThemes: picks.map((card) =>
                  card.categoryEligible === false ? [] : (card.themes ?? []),
                ),
              }
            : {
                pickThemes: [...picks, ...extras].map((card) => card.themes ?? []),
              }),
          seen: [],
        }),
      );
      const issue =
        dayOf(now) +
        "/" +
        createHash("sha256")
          .update(period + publication)
          .digest("hex");
      for (const [prefix, days] of [
        [issueKey, 1],
        [viewKey, 89],
        [followPrefix, 89],
      ] as const) {
        db.delete(kv)
          .where(and(like(kv.key, prefix + "%"), lt(kv.key, prefix + dayOf(now - days * day))))
          .run();
      }
      for (const section of ["picks", "archive", "sequels", "upcoming"] as const) {
        const cards = sections[section];
        if (
          cards.length &&
          !record(
            scope,
            () => ({
              kind: "exposure",
              issue: publication,
              section,
              observation: { type: "published", cards },
            }),
            period,
            db,
          )
        )
          return null;
      }
      db.insert(kv)
        .values({ key: issueKey + issue, value })
        .run();
      return issue;
    },
    { behavior: "immediate" },
  );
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

function recordRoster(
  db: Database,
  delivery: z.infer<typeof published>,
  input: z.infer<typeof roster>,
) {
  const { issue, section, kind, ids, limit, filtered, lead } = input;
  const list = delivery[section];
  const context = spreadContext(delivery, section, input.spread, ids);
  const paged = section === "upcoming" || (section === "archive" && !context.spread);
  const emptyTheme =
    section === "picks" &&
    !ids.length &&
    context.spread?.theme !== "For You" &&
    delivery.ranking !== "archive";
  if (
    (!list.length && !emptyTheme) ||
    (limit !== null) !== paged ||
    (limit !== null && ids.length > limit) ||
    (kind === "revealed" && !paged) ||
    (section !== "upcoming" &&
      filtered !== (!!context.spread && context.spread.theme !== "For You")) ||
    (lead && (section === "archive" || paged || !ids.length))
  )
    throw Error("Invalid printed section");
  const positions = new Map(
    list.map((card, index) => [card.animeId, { ...card, publishedPosition: index + 1 }]),
  );
  let last = 0;
  const cards = ids.map((id) => {
    const card = positions.get(id);
    if (!card || card.publishedPosition <= last) throw Error("Invalid printed order");
    last = card.publishedPosition;
    return card;
  });
  const key = createHash("sha256")
    .update(JSON.stringify([ids, limit, filtered, lead, context.spread]))
    .digest("hex");
  const printKey = section === "archive" && context.spread ? "archiveCategory" : section;
  if (delivery.prints[printKey] === key) return;
  if (
    record(
      section === "archive" ? "archive" : "seasonal",
      () => ({
        kind: "exposure",
        issue: delivery.publication,
        section,
        observation: { type: kind, cards, lead, limit, filtered, ...context },
      }),
      delivery.period,
      db,
    )
  ) {
    delivery.prints[printKey] = key;
    db.update(kv)
      .set({ value: JSON.stringify(delivery) })
      .where(eq(kv.key, issueKey + issue))
      .run();
  }
}

export function recordView(db: Database, input: z.infer<typeof viewInput>, now = Date.now()) {
  const observation = viewInput.parse(input);
  const { issue } = observation;
  db.transaction(
    () => {
      const period = interval("seasonal", db);
      if (!period) throw Error("Measurement disabled");
      const date = issue.slice(0, 10);
      if (date !== dayOf(now) && date !== dayOf(now - day)) throw Error("Issue expired");
      const match = eq(kv.key, issueKey + issue);
      const row = db.select().from(kv).where(match).get();
      if (!row) throw Error("Issue was not published");
      const delivery = published.parse(JSON.parse(row.value));
      const { ranking, publication } = delivery;
      const archive = ranking === "archive";
      if (delivery.period !== period || (archive && interval("archive", db) !== period))
        throw Error("Measurement disabled");
      if ("ids" in observation) {
        recordRoster(db, delivery, observation);
        return;
      }
      const { id, position, lead, kind, section: release } = observation;
      const section = release ?? (archive ? "archive" : "picks");
      const cards = delivery[section];
      const index = cards.findIndex((c) => c.animeId === id);
      const card = cards[index];
      const publishedPosition = index + 1;
      if (
        !card ||
        position > publishedPosition ||
        (lead && (archive || section === "upcoming" || position !== 1))
      )
        throw Error("Card was not published at this position");
      const context = spreadContext(delivery, section, observation.spread, [id], position);
      const placement = { ...card, position, publishedPosition, lead, ...context };
      const payload: ExposureEvent = {
        kind: "exposure",
        issue: publication,
        section,
        observation: { ...placement, type: kind },
      };
      if (kind !== "dwell" && kind !== "action") {
        if (interval("interactions", db) !== period)
          throw Error("Interaction measurement disabled");
        record("interactions", () => payload, period, db);
        return;
      }
      const slot = section + "/" + String(id);
      if (
        !delivery.seen.includes(slot) &&
        record(archive ? "archive" : "seasonal", () => payload, period, db)
      ) {
        delivery.seen.push(slot);
        db.update(kv)
          .set({ value: JSON.stringify(delivery) })
          .where(match)
          .run();
      }
      // Keep the historical first-six diagnostic comparable. A refill can
      // reach the first spread without being an original top-six pick.
      if (
        release ||
        (context.spread && (context.spread.theme !== "For You" || publishedPosition > spreadSize))
      )
        return;
      const policy = card.localFill ? "local" : ranking;
      const diagnostic: View = {
        at: now,
        tmdbId: card.tmdbId,
        section: archive ? "archive" : "picks",
        position,
        lead,
        issue,
        publishedPosition,
        requested: archive || policy === "local" ? "local" : "claude",
        served: policy === "claude" ? "claude" : "local",
        fallback: policy === "unavailable" || policy === "shorter" ? policy : null,
        kind,
      };
      // A failure in the older daily rollup must not roll back the qualified event.
      try {
        db.$client.transaction(() => {
          saveDiagnostic(db, diagnostic);
        })();
      } catch {
        researchGap(db);
      }
    },
    { behavior: "immediate" },
  );
}

// The original first-series-per-day diagnostic has its own follow-up clock.
function saveDiagnostic(tx: Database, current: View) {
  const now = current.at;
  const key = viewKey + receiptKey(current);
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
}
