import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import {
  RankingError,
  requestRanking,
  type RankingInput,
} from "../../integrations/anthropic/client";
import type { calendarSeasons } from "../../integrations/anilist/client";
import type { TvMapping } from "../../integrations/idmap/client";
import { createLogger } from "../../lib/logger";
import type { RankingTrace } from "./season-selection";
import { cooldownMs } from "./cooldown";
import {
  encodeIdentities,
  rankingIdentity,
  reuseOrder,
  type RankingIdentity,
} from "./ranking-identity";

const log = createLogger();
const key = "discover/ranking";
const releases = "discover/ranking/slots";
const attempt = z.strictObject({
  started: z.int().nonnegative(),
  fingerprint: z.hash("sha256"),
  order: z.array(z.int().positive()).max(30).nullable().optional(),
});
const reservation = z.union([attempt, z.strictObject({ upgradedAt: z.int().nonnegative() })]);
type Database = ReturnType<typeof getDatabase>;
type Result = ReturnType<typeof reuseOrder>;
interface Claim {
  started: number;
  value: string;
}

// One library, one paid attempt. Commit before sending, including on timeout or restart.
function reserve(db: Database, current: RankingIdentity, trace?: RankingTrace) {
  return db.transaction(
    (tx) => {
      const row = tx.select().from(kv).where(eq(kv.key, key)).get();
      const started = Date.now();
      if (row) {
        const prior = reservation.parse(JSON.parse(row.value));
        if ("upgradedAt" in prior) {
          if (started < prior.upgradedAt + cooldownMs) {
            if (trace)
              trace.attempt = { source: "cooldown", started: prior.upgradedAt, fingerprint: null };
            return "local" as const;
          }
        } else if (started < prior.started + cooldownMs) {
          if (trace)
            trace.attempt = {
              source: "cooldown",
              started: prior.started,
              fingerprint: prior.fingerprint,
            };
          if (prior.order === undefined)
            return prior.fingerprint === current.fingerprint
              ? { pending: row.value }
              : ("local" as const);
          const reused = reuseOrder(
            prior,
            row.value,
            current,
            () => tx.select().from(kv).where(eq(kv.key, releases)).get()?.value,
          );
          if (trace?.attempt && reused !== "local") trace.attempt.source = "cached";
          return reused;
        }
      }
      tx.delete(kv).where(eq(kv.key, releases)).run();
      const value = JSON.stringify({ started, fingerprint: current.fingerprint });
      tx.insert(kv)
        .values({ key, value })
        .onConflictDoUpdate({ target: kv.key, set: { value } })
        .run();
      return { started, value };
    },
    { behavior: "immediate" },
  );
}

async function load(
  apiKey: string,
  input: RankingInput,
  identity: RankingIdentity,
  db: Database,
  claim: Claim,
  attempt?: RankingTrace["attempt"],
): Promise<Result> {
  let order: number[] | null;
  try {
    order = await requestRanking(apiKey, input, attempt);
  } catch (error) {
    if (!(error instanceof RankingError)) throw error;
    log.warn({ reason: error.message }, "Claude ranking unavailable, keeping local picks");
    // Null records a confirmed failure. An absent order is still pending.
    order = null;
  }
  // A late response must never overwrite a newer window.
  try {
    const value = JSON.stringify({
      started: claim.started,
      fingerprint: identity.fingerprint,
      order,
    });
    return db.transaction(
      (tx) => {
        if (Date.now() >= claim.started + cooldownMs) return "local" as const;
        const updated = tx
          .update(kv)
          .set({ value })
          .where(and(eq(kv.key, key), eq(kv.value, claim.value)))
          .run();
        if (!updated.changes) return "local" as const;
        if (order)
          tx.insert(kv)
            .values({ key: releases, value: encodeIdentities(value, identity.slots) })
            .run();
        return order;
      },
      { behavior: "immediate" },
    );
  } catch {
    log.warn("Could not persist the Discover result, retaining the paid cooldown");
    return "local";
  }
}

export function lookupOrder(database: typeof getDatabase) {
  const pending = new Map<string, Promise<Result>>();
  return async (
    apiKey: string,
    input: RankingInput,
    ids: readonly number[],
    mapping?: ReadonlyMap<number, TvMapping>,
    season?: ReturnType<typeof calendarSeasons>[0],
    trace?: RankingTrace,
  ): Promise<Result> => {
    let db: Database;
    let claim: ReturnType<typeof reserve>;
    let identity: RankingIdentity;
    try {
      identity = rankingIdentity(input, ids, mapping, season);
      db = database();
      claim = reserve(db, identity, trace);
    } catch {
      if (trace) trace.attempt = { source: "unknown", started: null, fingerprint: null };
      log.warn("Cannot verify Discover cooldown, keeping local picks");
      return "local";
    }
    if (claim === "local" || !claim || Array.isArray(claim) || "retained" in claim) return claim;
    // Only join an identical, still-current claim. Another worker or a changed
    // catalog can show local picks immediately while this request is pending.
    if ("pending" in claim) {
      const shared = pending.get(claim.pending);
      if (shared && trace?.attempt) trace.attempt.source = "pending";
      return shared ?? "local";
    }
    if (trace)
      trace.attempt = {
        source: "request",
        started: claim.started,
        fingerprint: identity.fingerprint,
      };
    const token = claim.value;
    const result = load(apiKey, input, identity, db, claim, trace?.attempt).finally(() =>
      pending.delete(token),
    );
    pending.set(token, result);
    return result;
  };
}
