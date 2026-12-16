import type { RankedPick } from "../../../domain/recommend/rank";
import { publishedRanking, selectSeason } from "../season-selection";
import { digest, pair, prepare, type Frozen, type Outcome, type Snapshot } from "./snapshot";

function retrieval(s: Snapshot, target: number | undefined, slots: number[]) {
  if (target === undefined) return "noStart";
  const c = s.candidates.find((item) => item.id === target);
  if (!c) return "missingCatalog";
  if (c.tmdbId === null) return "missingMapping";
  if (s.dismissed.includes(target) || s.library.includes(c.tmdbId)) return "excluded";
  if (s.sequels.includes(target)) return "sequel";
  if (s.stale.includes(target)) return "stale";
  return slots.includes(target) ? "shortlisted" : "outsideShortlist";
}

export async function localList(s: Snapshot, prepared = prepare(s)) {
  const local = await selectSeason(prepared.eligible, prepared.weights);
  return local.picks.filter((p) => !s.stale.includes(p.id)).map((p) => p.id);
}

type ObserveOrder = (caseId: number, ids: readonly number[]) => void;

async function score(s: Snapshot, row: Outcome, expectedSlots: number[], observe?: ObserveOrder) {
  const prepared = prepare(s);
  const { eligible, weights, slots } = prepared;
  if (digest(slots) !== digest(expectedSlots))
    throw Error("Shortlist drift. Freeze a new snapshot before scoring.");
  const target = row.start?.id;
  const status = retrieval(s, target, slots);
  const visible = (picks: Pick<RankedPick, "id">[]) =>
    picks.filter((p) => !s.stale.includes(p.id)).map((p) => p.id);
  const rank = (ids: number[]) => ids.findIndex((id) => id === target) + 1;
  const popularity = eligible
    .toSorted((a, b) => b.popularity - a.popularity || a.id - b.id)
    .slice(0, 6);
  const control = await selectSeason(
    eligible.map((c) => ({ ...c, recommendedBy: null })),
    {},
  );
  const localIds = await localList(s, prepared);
  const draws = await Promise.all(
    row.draws.map(async (d) => {
      let calls = 0;
      const selected = await selectSeason(eligible, weights, () => {
        calls++;
        return Promise.resolve("order" in d ? d.order : null);
      });
      if (calls !== 1) throw Error("Recorded order for ineligible selection");
      const ids = visible(selected.picks);
      const used = publishedRanking(selected, ids) === "claude";
      if (used) observe?.(s.caseId, ids);
      const unchanged = ids.length === localIds.length && ids.every((id, i) => localIds[i] === id);
      if (selected.ranking !== "claude" && !unchanged) throw Error("Local fallback diverged");
      return {
        ranking: selected.ranking,
        used,
        failure: "failure" in d ? d.failure : null,
        rank: rank(ids),
        shown: ids.length,
        unchanged,
        overlap: ids.filter((id) => localIds.includes(id)).length,
      };
    }),
  );
  return {
    caseId: s.caseId,
    retrieval: status,
    eligible: eligible.length,
    shortlisted: slots.length,
    popularity: rank(visible(popularity)),
    control: rank(visible(control.picks)),
    personalized: rank(localIds),
    shown: localIds.length,
    draws,
  } as const;
}

function mean(values: number[]) {
  return values.reduce((total, n) => total + n, 0) / values.length;
}
// Sixtieths represent every reciprocal rank in the final six exactly, including ties.
const rankScale = 60;
export function rankPoints(rank: number) {
  return rank ? rankScale / rank : 0;
}
export function metrics(groups: number[][]) {
  const average = (value: (rank: number) => number) =>
    mean(groups.map((group) => mean(group.map(value))));
  return {
    count: groups.length,
    hits: groups.length ? average((rank) => Number(rank > 0)) : null,
    topOne: groups.length ? average((rank) => Number(rank === 1)) : null,
    mrr: groups.length ? average(rankPoints) / rankScale : null,
  };
}

type Scored = Awaited<ReturnType<typeof score>>;

export function eligibleStart(c: Scored) {
  return c.retrieval === "shortlisted" || c.retrieval === "outsideShortlist";
}

export function pairedPointDelta(c: Scored, incumbent?: Scored) {
  const total = (row: Scored) => row.draws.reduce((sum, d) => sum + rankPoints(d.rank), 0);
  const delta =
    total(c) - (incumbent ? total(incumbent) : rankPoints(c.personalized) * c.draws.length);
  return { points: delta, draws: c.draws.length };
}

// Audience comparisons already supply one integer difference per start.
export type PointDelta = number | ReturnType<typeof pairedPointDelta>;

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

// Put each start's average on a common integer scale before summing. Dividing
// first can leave a positive bootstrap interval when thirds cancel exactly.
export function pointUnits(deltas: Iterable<PointDelta>) {
  let common = 1;
  for (const delta of deltas) {
    if (typeof delta === "number") continue;
    common *= delta.draws / gcd(common, delta.draws);
  }
  return {
    scale: common * rankScale,
    units: (delta: PointDelta) =>
      typeof delta === "number" ? delta * common : delta.points * (common / delta.draws),
  };
}

export function summarizePairs(deltas: PointDelta[]) {
  if (!deltas.length) return null;
  const { scale, units } = pointUnits(deltas);
  const points = deltas.map(units);
  return {
    wins: points.filter((n) => n > 0).length,
    ties: points.filter((n) => n === 0).length,
    losses: points.filter((n) => n < 0).length,
    deltaMRR: mean(points) / scale,
  };
}

export async function replay(input: Frozen, outcomes: object, observe?: ObserveOrder) {
  const { scores } = await replayWithEvidence(input, outcomes, observe);
  return scores;
}

// Keep the evidence private until scoring finishes. Pair validates and detaches the
// labels, but its snapshots still refer to the manifest. Hash the original key order.
export async function replayWithEvidence(
  manifest: Frozen,
  outcomes: object,
  observe?: ObserveOrder,
) {
  const input = structuredClone(manifest);
  const rows = pair(input, outcomes);
  const outcomesHash = digest(outcomes);
  const cases = await Promise.all(rows.map(({ s, row, slots }) => score(s, row, slots, observe)));
  const scored = cases.filter(eligibleStart);
  const paired = scored.filter((c) => c.draws.length);
  const draws = cases.flatMap((c) => c.draws);
  const groups = paired.map((c) => c.draws.map((d) => d.rank));
  const deltas = paired.map((c) => pairedPointDelta(c));
  const usedOrders = paired
    .map((c) => c.draws.filter((d) => d.used).map((d) => d.rank))
    .filter((g) => g.length);
  const scores = {
    version: 1,
    sha256: input.sha256,
    outcomesHash,
    cases,
    popularity: metrics(scored.map((c) => [c.popularity])),
    control: metrics(scored.map((c) => [c.control])),
    smallPools: metrics(
      scored.filter((c) => c.eligible >= 2 && c.eligible <= 6).map((c) => [c.personalized]),
    ),
    paired: summarizePairs(deltas),
    usedOrders: usedOrders.length ? metrics(usedOrders) : null,
    personalized: metrics(scored.map((c) => [c.personalized])),
    pairedLocal: paired.length ? metrics(paired.map((c) => [c.personalized])) : null,
    replayed: paired.length ? metrics(groups) : null,
    draws: draws.length,
    used: draws.filter((d) => d.used).length,
    uncredited: draws.filter((d) => d.ranking === "claude" && !d.used).length,
    fallbacks: draws.filter((d) => d.ranking !== "claude").length,
    apiCalls: 0,
    costUsd: 0,
  };
  const labels = { sha256: input.sha256, outcomes: rows.map(({ row }) => row) };
  return { scores, input, labels };
}
