import { qualityFor } from "./quality";
import { affinity, contribution, type Features } from "../taste/profile";
export interface Candidate {
  id: number;
  genres: string[];
  features: Features;
  quality: number;
  rankingQuality?: number;
  rankingMal?: { mean: number; votes: number; at: number };
  popularity: number;
  recommendedBy: string | null;
}
export interface RankedPick {
  id: number;
  why: string;
  wildcard: boolean;
}
export function rerankPicks(picks: RankedPick[], rerank?: (ids: readonly number[]) => number[]) {
  if (!rerank) return picks;
  const order = rerank(picks.map((p) => p.id)),
    original = new Map(picks.map((p) => [p.id, p]));
  if (order.length !== picks.length || new Set(order).size !== picks.length)
    throw new Error("Reranker must return every original pick exactly once.");
  return order.map((id) => {
    const pick = original.get(id);
    if (!pick) throw new Error("Reranker returned a new title.");
    return pick;
  });
}
function similarity(a: Candidate, b: Candidate) {
  const keys = Object.keys(a.features),
    other = Object.keys(b.features);
  const common = keys.filter((k) => Object.hasOwn(b.features, k)).length;
  return common / Math.max(1, keys.length + other.length - common);
}
function reason(c: Candidate, weights: Features, wild: boolean) {
  if (wild)
    return c.quality
      ? `A wildcard · ${String(c.quality)}% on AniList`
      : "A wildcard among popular releases";
  if (c.recommendedBy) return "Recommended by fans of " + c.recommendedBy;
  // Generic casting labels still inform ranking. Explain the fit with story,
  // genre or studio evidence using the same contribution as the local score.
  const matches = Object.entries(c.features)
    .filter(
      ([key]) =>
        /^(Genre|Tag|Studio): /.test(key) &&
        !/^Tag: ((Male|Female) Protagonist|Primarily .+ Cast)$/.test(key),
    )
    .map(([key, relevance]) => ({
      label: key.slice(key.indexOf(": ") + 2),
      score: contribution(weights[key] ?? 0, relevance),
    }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score);
  const labels = [...new Set(matches.map((match) => match.label))].slice(0, 2);
  if (labels.length) return "Your library favours " + labels.join(" and ");
  return c.quality ? `${String(c.quality)}% on AniList` : "Popular this season";
}
export function localScore(c: Candidate, weights: Features) {
  return (
    affinity(weights, c.features) +
    (c.recommendedBy ? 1.5 : 0) +
    qualityFor(c) / 100 +
    Math.log1p(c.popularity) / 100
  );
}
// Both ends of the inclusive eight-point window can round during rating
// conversion and vote weighting. Keep the tolerance on the 100-point scale.
function withinWildcardRange(best: number, quality: number) {
  return best - quality <= 8 + 2 * Number.EPSILON * 100;
}

// A wildcard is a chance to learn, so prefer neutral territory to negative
// evidence. On equal distance from neutral, favour the positive signal.
function reserves(candidates: readonly Candidate[], weights: Features, exclude?: Candidate) {
  const eligible = exclude ? candidates.filter((c) => c !== exclude) : candidates;
  const best = Math.max(...eligible.map(qualityFor));
  const options = eligible
    .filter((c) => withinWildcardRange(best, qualityFor(c)))
    .map((c) => ({ candidate: c, fit: affinity(weights, c.features) }))
    .sort(
      (a, b) =>
        qualityFor(b.candidate) - qualityFor(a.candidate) ||
        b.candidate.popularity - a.candidate.popularity,
    );
  const byFit = options.toSorted((a, b) => a.fit - b.fit);
  // In a short issue the reserve orders existing entries. Keep the weakest
  // fit last so a negative vote can never move it ahead of a neutral title.
  if (candidates.length < 6) return byFit.slice(0, 1).map((entry) => entry.candidate);
  // Never move the only positive match behind five conflicts.
  const pool =
    (byFit.at(-1)?.fit ?? 0) > 0 && (byFit.at(-2)?.fit ?? 0) < 0 ? byFit.slice(0, -1) : byFit;
  return pool
    .toSorted((a, b) => Math.abs(a.fit) - Math.abs(b.fit) || b.fit - a.fit)
    .map((entry) => entry.candidate);
}

function fillBlock(
  candidates: readonly Candidate[],
  score: (candidate: Candidate) => number,
  size: number,
  wildcard?: Candidate,
) {
  const block: Candidate[] = [];
  const counts = new Map<string, number>();
  for (let position = 0; position < size; position++) {
    const reserve = wildcard && !block.includes(wildcard) ? wildcard : undefined;
    const pool = candidates.filter(
      (c) =>
        !block.includes(c) &&
        c !== reserve &&
        c.genres.every((g) => (counts.get(g) ?? 0) < (reserve?.genres.includes(g) ? 1 : 2)),
    );
    const adjusted = (c: Candidate) =>
      score(c) - Math.max(0, ...block.map((b) => similarity(b, c))) * 0.9;
    const pick =
      reserve && position === size - 1
        ? reserve
        : (pool.sort((a, b) => adjusted(b) - adjusted(a) || a.id - b.id)[0] ?? reserve);
    if (!pick) break;
    block.push(pick);
    for (const genre of pick.genres) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return { block, wildcard };
}

// A multi-genre title can consume the last slot for two genres. On later
// archive pages, try deferring one such title without giving up the wildcard
// or the sole positive match. The first page and seasonal shortlist are fixed.
function extendArchivePage(
  remaining: Candidate[],
  weights: Features,
  score: (candidate: Candidate) => number,
  selected: ReturnType<typeof fillBlock>,
) {
  const fit = (page: Candidate[]) =>
    page.slice(0, selected.block.length).reduce((sum, c) => sum + affinity(weights, c.features), 0);
  const originalFit = fit(selected.block);
  const positive = remaining.filter((c) => affinity(weights, c.features) > 0);
  const only = positive.length === 1 ? positive[0] : undefined;
  for (const defer of selected.block.toReversed()) {
    if (defer === selected.wildcard || defer === only || defer.genres.length < 2) continue;
    const next = fillBlock(
      remaining.filter((c) => c !== defer),
      score,
      6,
      selected.wildcard,
    );
    if (next.block.length !== 6 || fit(next.block) + 1e-9 < originalFit) continue;
    if (only && selected.block.includes(only) && !next.block.includes(only)) continue;
    return next;
  }
  return selected;
}

// The only personal match may be the sole title in the quality window,
// or lose its genre slot to the reserve. Secure a full group first, then
// give another title the wildcard so the match can earn its ranked place.
function protectMatch(
  candidates: Candidate[],
  weights: Features,
  score: (candidate: Candidate) => number,
  selected: ReturnType<typeof fillBlock>,
  singlePage: boolean,
) {
  const positive = candidates.filter((c) => affinity(weights, c.features) > 0);
  const only = positive.length === 1 ? positive[0] : undefined;
  if (!only || (selected.block.includes(only) && only !== selected.wildcard)) return selected;
  // A long shortlist or archive can surface this title on a later page.
  // Moving it between pages can strand other titles behind a genre cap.
  if (
    only !== selected.wildcard &&
    (!singlePage || candidates.some((c) => !withinWildcardRange(qualityFor(c), qualityFor(only))))
  )
    return selected;
  const pool =
    selected.wildcard === only ? selected.block : fillBlock(candidates, score, 6, only).block;
  if (pool.length !== 6) return selected;
  const ranked = pool.toSorted((a, b) => a.id - b.id);
  return fillBlock(ranked, score, 6, reserves(ranked, weights, only)[0]);
}

export function choosePicks(
  candidates: readonly Candidate[],
  weights: Features,
  requested: number | "archive" = 6,
  priority?: ReadonlyMap<number, number>,
): RankedPick[] {
  const limit = requested === "archive" ? candidates.length : requested;
  const remaining = [...candidates].sort((a, b) => a.id - b.id);
  const result: RankedPick[] = [];
  const alternatives: { start: number; page: RankedPick[] }[] = [];
  const explain = ({ block, wildcard }: ReturnType<typeof fillBlock>) =>
    block.map((pick) => ({
      id: pick.id,
      why: reason(pick, weights, pick === wildcard),
      wildcard: pick === wildcard,
    }));
  const score = (c: Candidate) => priority?.get(c.id) ?? localScore(c, weights);
  while (remaining.length && result.length < limit) {
    const size = Math.min(limit - result.length, 6);
    const options = size === 6 ? reserves(remaining, weights) : [];
    let selected = fillBlock(remaining, score, size, options[0]);
    // A title spanning two genres can shorten the issue. Try the next
    // most suitable reserve first, stopping as soon as six picks fit.
    for (const candidate of options.slice(1)) {
      if (selected.block.length === size) break;
      const alternative = fillBlock(remaining, score, size, candidate);
      if (alternative.block.length > selected.block.length) selected = alternative;
    }
    if (
      requested === "archive" &&
      result.length &&
      remaining.length > 6 &&
      selected.block.length < 6
    ) {
      const extended = extendArchivePage(remaining, weights, score, selected);
      if (extended !== selected) {
        alternatives.push({ start: result.length, page: explain(selected) });
        selected = extended;
      }
    }
    if (size === 6) selected = protectMatch(remaining, weights, score, selected, requested === 6);
    for (const pick of selected.block) remaining.splice(remaining.indexOf(pick), 1);
    result.push(...explain(selected));
    if (selected.block.length < 6) break;
  }
  // A later genre cap can still strand a deferred release. Restore the
  // original short ending if any of its picks would disappear.
  for (const { start, page } of alternatives.reverse()) {
    if (page.some((pick) => !result.some((item) => item.id === pick.id)))
      result.splice(start, result.length - start, ...page);
  }
  return result;
}
