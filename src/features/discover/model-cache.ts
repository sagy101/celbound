import type { getDatabase } from "../../db/client";
import {
  RankingError,
  requestRanking,
  type RankingInput,
} from "../../integrations/anthropic/client";
import type { calendarSeasons } from "../../integrations/anilist/client";
import type { TvMapping } from "../../integrations/idmap/client";
import { createLogger } from "../../lib/logger";
import type { RankingTrace } from "./season-selection";
import { finish, reserve, type Claim, type Result } from "./model-reservation";
import { rankingIdentity, type RankingIdentity } from "./ranking-identity";

const log = createLogger();
type Database = ReturnType<typeof getDatabase>;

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
    log.warn({ reason: error.message }, "Claude ranking unavailable, using saved or local picks");
    // Null records a confirmed failure. An absent order is still pending.
    order = null;
  }
  // A late response must never overwrite a newer window.
  try {
    return finish(db, claim, identity, order);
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
    // Only join an identical, still-current claim. Other processes reuse eligible prior picks.
    if ("pending" in claim) {
      const shared = pending.get(claim.pending);
      const saved = shared ? undefined : claim.saved;
      if (trace)
        trace.attempt = {
          source: shared ? "pending" : saved ? "cached" : "cooldown",
          started: saved?.started ?? claim.started,
          fingerprint: saved?.fingerprint ?? identity.fingerprint,
        };
      return shared ?? saved?.order ?? "local";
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
