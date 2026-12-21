import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { RankingError } from "../../integrations/anthropic/client";
import { createLogger } from "../../lib/logger";
import { cooldownMs } from "./cooldown";
import { encodeIdentities, reuseOrder, type RankingIdentity } from "./ranking-identity";
import type { RankingTrace } from "./season-selection";

const log = createLogger();
const key = "discover/ranking";
const releases = "discover/ranking/slots";
const previous = "discover/ranking/previous";
const attempt = z.strictObject({
  started: z.int().nonnegative(),
  fingerprint: z.hash("sha256"),
  order: z.array(z.int().positive()).max(30).nullable().optional(),
});
const reservation = z.union([attempt, z.strictObject({ upgradedAt: z.int().nonnegative() })]);
type Database = ReturnType<typeof getDatabase>;
export type Result = ReturnType<typeof reuseOrder> | null;
type Reused = Exclude<Result, "local" | null>;
export interface Claim {
  started: number;
  value: string;
  fallback: Reused | undefined;
}

// A damaged result must neither grant an early attempt nor prevent future refreshes.
function savedOrder(
  receipt: string | undefined,
  slots: string | undefined,
  current: RankingIdentity,
) {
  if (!receipt || !slots) return;
  try {
    const saved = attempt.parse(JSON.parse(receipt));
    if (!saved.order) return;
    const order = reuseOrder(saved.order, saved.fingerprint, receipt, current, slots);
    if (order !== "local") return { order, started: saved.started, fingerprint: saved.fingerprint };
  } catch (error) {
    if (!(
      error instanceof SyntaxError ||
      error instanceof z.ZodError ||
      error instanceof RankingError
    ))
      throw error;
    log.warn("Ignoring unreadable Discover order");
  }
}

// One library, one paid attempt. Commit before sending, including on timeout or restart.
export function reserve(db: Database, current: RankingIdentity, trace?: RankingTrace) {
  return db.transaction(
    (tx) => {
      const read = (name: string) => tx.select().from(kv).where(eq(kv.key, name)).get()?.value;
      const receipt = read(key);
      const started = Date.now();
      let fallback: Reused | undefined;
      const prior = receipt === undefined ? undefined : reservation.parse(JSON.parse(receipt));
      if (prior && "upgradedAt" in prior) {
        if (started < prior.upgradedAt + cooldownMs) {
          if (trace)
            trace.attempt = { source: "cooldown", started: prior.upgradedAt, fingerprint: null };
          return "local" as const;
        }
      } else if (prior && receipt) {
        const saved = savedOrder(prior.order ? receipt : read(previous), read(releases), current);
        const waiting = started < prior.started + cooldownMs;
        if (waiting && prior.order === undefined && prior.fingerprint === current.fingerprint)
          return { pending: receipt, saved, started: prior.started };
        if (saved && (waiting || Array.isArray(saved.order))) {
          if (trace)
            trace.attempt = {
              source: "cached",
              started: saved.started,
              fingerprint: saved.fingerprint,
            };
          return saved.order;
        }
        if (waiting) {
          const failed = prior.order === null && prior.fingerprint === current.fingerprint;
          if (trace)
            trace.attempt = {
              source: failed ? "cached" : "cooldown",
              started: prior.started,
              fingerprint: prior.fingerprint,
            };
          return failed ? null : ("local" as const);
        }
        fallback = saved?.order;
        // Keep the existing receipt and slot proof readable by older builds.
        // Only a pending/failed refresh needs a separate copy of the last success.
        if (prior.order)
          tx.insert(kv)
            .values({ key: previous, value: receipt })
            .onConflictDoUpdate({ target: kv.key, set: { value: receipt } })
            .run();
      }
      const value = JSON.stringify({ started, fingerprint: current.fingerprint });
      tx.insert(kv)
        .values({ key, value })
        .onConflictDoUpdate({ target: kv.key, set: { value } })
        .run();
      return { started, value, fallback };
    },
    { behavior: "immediate" },
  );
}

export function finish(
  db: Database,
  claim: Claim,
  identity: RankingIdentity,
  order: number[] | null,
): Result {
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
      if (!order) return claim.fallback ?? null;
      const slots = encodeIdentities(value, identity.slots);
      tx.insert(kv)
        .values({ key: releases, value: slots })
        .onConflictDoUpdate({ target: kv.key, set: { value: slots } })
        .run();
      tx.delete(kv).where(eq(kv.key, previous)).run();
      return order;
    },
    { behavior: "immediate" },
  );
}
