import { metrics } from "./replay";
import type { Snapshot } from "./snapshot";

type Title = Snapshot["candidates"][number];

// Allow arithmetic roundoff at the inclusive boundary on a 100-point scale.
const fullPoint = 10 - Number.EPSILON * 100;

// Only compare editions with dated ratings on every original competitor.
// Membership uses the original scores and publishable pool, never the adjusted scores.
export function pairedReach(
  editions: { index: number; titles: Title[] }[],
  ranked: number[][],
  baseline: number[][],
  priorWeight: number,
  outcomes?: { start: Title | undefined }[],
) {
  const rows = editions.flatMap(({ index, titles }) => {
    const list = ranked[index];
    const original = baseline[index];
    // The upper middle gives the same strict lower half as the median, including ties.
    const middle = titles.map((c) => c.popularity).sort((a, b) => a - b)[
      Math.floor(titles.length / 2)
    ];
    if (!list || !original || middle === undefined) throw Error("Missing paired edition");
    return titles.map((title) => {
      if (!title.mal) throw Error("Missing paired rating");
      return {
        before: original.includes(title.id),
        rank: list.indexOf(title.id) + 1,
        chosen: outcomes?.[index]?.start?.id === title.id,
        lessPopular: title.popularity < middle,
        lowSupport: title.mal.votes < priorWeight,
        gap: title.mal.mean * 10 - title.quality,
      };
    });
  });
  function summarize(group: typeof rows) {
    return {
      eligible: group.length,
      shown: group.filter((r) => r.rank > 0).length,
      entered: group.filter((r) => r.rank > 0 && !r.before).length,
      left: group.filter((r) => !r.rank && r.before).length,
      ...(outcomes ? { scored: metrics(group.filter((r) => r.chosen).map((r) => [r.rank])) } : {}),
    };
  }
  return {
    lessPopular: summarize(rows.filter((r) => r.lessPopular)),
    lowSupport: summarize(rows.filter((r) => r.lowSupport)),
    higherMAL: summarize(rows.filter((r) => r.gap >= fullPoint)),
    higherAniList: summarize(rows.filter((r) => r.gap <= -fullPoint)),
  };
}
