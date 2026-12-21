import { qualityFor } from "../../domain/recommend/quality";
import { choosePicks, type Candidate, type RankedPick } from "../../domain/recommend/rank";
import { affinity, type Features } from "../../domain/taste/profile";
import type { RankingInput } from "../../integrations/anthropic/client";
import type { RankingRun } from "../../integrations/anthropic/usage";
import type { Ranking } from "./types";
import { spreadSize, seasonLimit } from "./themes";

export type SeasonLimit = typeof spreadSize | typeof seasonLimit;

// A tie can cross the ballot cutoff. Rebuild the same request in every process locale.
const traitNames = new Intl.Collator("en-US");

export function traits(features: Features) {
  return Object.entries(features)
    .filter(
      ([name, value]) =>
        /^(Tag|Genre|Studio|Source|Length|Format): .{1,48}$/.test(name) && Math.abs(value) >= 0.01,
    )
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || traitNames.compare(a[0], b[0]));
}

export function preference([name, weight]: [string, number]): [string, number] {
  return [name, Math.sign(weight) * Math.ceil(10 * Math.log1p(Math.abs(weight)))];
}

// Keep title, recommendation source, account history and stable IDs out of the request.
export function ballot(candidates: Candidate[], weights: Features): RankingInput {
  const preferences = traits(weights).slice(0, 16).map(preference);
  return {
    preferences,
    candidates: candidates.map((c, i) => ({
      slot: i + 1,
      quality: qualityFor(c),
      recommended: c.recommendedBy !== null,
      traits: traits(c.features)
        .slice(0, 10)
        .map(([name]) => name),
    })),
  };
}
// A model order needs at least two surviving picks to establish relative order.
export function publishedRanking(
  { ranking, retained }: Pick<Selection, "ranking" | "retained">,
  shown: readonly number[],
): Ranking {
  const ranked = retained ? shown.filter((id) => retained.has(id)) : shown;
  return ranking === "claude" && ranked.length < 2 ? "local" : ranking;
}

// Request-local evidence stays out of the returned cards and the model payload.
export interface RankingTrace {
  local?: number[];
  request?: { input: RankingInput; slots: number[] };
  attempt?: {
    source: "request" | "pending" | "cached" | "cooldown" | "unknown";
    started: number | null;
    fingerprint: string | null;
    run?: RankingRun;
  };
  response?: number[] | { retained: number[] } | null | "local";
}

interface Selection {
  ranking: Ranking;
  picks: RankedPick[];
  retained?: ReadonlySet<number> | undefined;
}

// Keep the single-page reserve and genre rules on the first spread. Only fill
// later spreads from the remaining shortlist when taste evidence permits.
function extend(
  selection: Selection,
  pool: readonly Candidate[],
  weights: Features,
  limit: SeasonLimit,
  priority?: ReadonlyMap<number, number>,
): Selection {
  if (limit === spreadSize || selection.picks.length < spreadSize) return selection;
  const seen = new Set(selection.picks.map((p) => p.id));
  const remaining = pool.filter((c) => !seen.has(c.id) && affinity(weights, c.features) >= 0);
  const extra = choosePicks(remaining, weights, limit - selection.picks.length, priority);
  return { ...selection, picks: [...selection.picks, ...extra] };
}

export async function selectSeason(
  candidates: readonly Candidate[],
  weights: Features,
  orderFor?: (
    input: RankingInput,
    ids: readonly number[],
  ) => Promise<number[] | { retained: number[] } | null | "local">,
  trace?: RankingTrace,
  limit: SeasonLimit = spreadSize,
): Promise<Selection> {
  // Offline replay and model fallback compare just the opening six.
  const first = { ranking: "local", picks: choosePicks(candidates, weights) } satisfies Selection;
  if (trace) trace.local = first.picks.map((pick) => pick.id);
  if ((limit === spreadSize && !orderFor && !trace) || first.picks.length < 2) return first;
  const shortlist = choosePicks(candidates, weights, 30);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const pool = shortlist.flatMap((p) => byId.get(p.id) ?? []);
  const local = extend(first, pool, weights, limit);
  if (!orderFor && !trace) return local;
  const input = ballot(pool, weights);
  if (!input.preferences.length) return local;
  const slots = pool.map((c) => c.id);
  if (trace) trace.request = { input, slots };
  if (!orderFor) return local;
  const response = await orderFor(input, slots);
  if (trace) trace.response = response;
  if (response === "local") return local;
  if (!response) return { ranking: "unavailable", picks: local.picks };

  const retained = Array.isArray(response) ? undefined : new Set<number>();
  const order = Array.isArray(response)
    ? response
    : [
        ...response.retained,
        ...input.candidates.map((c) => c.slot).filter((slot) => !response.retained.includes(slot)),
      ];

  // Rank relevance on a three-point scale. Keep the same similarity penalty, genre limits,
  // wildcard reserve and local, evidence-backed explanations in both modes.
  const priority = new Map<number, number>();
  for (const [i, slot] of order.entries()) {
    const c = pool[slot - 1];
    if (!c) throw new Error("Ranking slot outside the shortlist");
    if (!Array.isArray(response) && i < response.retained.length) retained?.add(c.id);
    priority.set(c.id, (3 * (order.length - i)) / order.length);
  }
  const picks = choosePicks(pool, weights, spreadSize, priority);
  if (picks.length < first.picks.length) return { ...local, ranking: "shorter" };
  const ranked = { ranking: "claude", picks } satisfies Selection;
  if (!retained) return extend(ranked, pool, weights, limit, priority);
  const result = { ...ranked, retained };
  return publishedRanking(
    result,
    picks.map((p) => p.id),
  ) === "claude"
    ? extend(result, pool, weights, limit, priority)
    : local;
}
