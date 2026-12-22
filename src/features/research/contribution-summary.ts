import { z } from "zod";
import { analyzeResearch } from "./analysis";
import { day } from "./analysis-pace";
import type { ResearchEvent } from "./events";

const group = z.enum(["10-24", "25-49", "50-99", "100+"]).nullable();
export const contributionReport = z.strictObject({
  version: z.literal(1),
  period: z.literal("first 60 days"),
  distinctSeries: z
    .strictObject({
      eligibleViewsUnder14Days: group,
      eligibleViews14To29Days: group,
      eligibleViews30DaysOrMore: group,
      firstMarkWithin14Days: group,
      secondMarkWithin30Days: group,
      added: group,
      dismissed: group,
      verifiedEpisodePage: group,
      verifiedSeriesPage: group,
      searchPage: group,
    })
    .refine((groups) => Object.values(groups).some((value) => value !== null)),
});

export function contributionCutoff(since: number) {
  return since + 60 * day;
}

function range(count: number) {
  if (count < 10) return null;
  if (count < 25) return "10-24";
  if (count < 50) return "25-49";
  if (count < 100) return "50-99";
  return "100+";
}

function actionCounts(events: ResearchEvent[]) {
  const added = new Set<number>();
  const dismissed = new Set<number>();
  const episodes = new Set<number>();
  const series = new Set<number>();
  const searches = new Set<number>();
  for (const { payload } of events) {
    if (payload.kind === "actions") {
      if (payload.action === "add") added.add(payload.tmdbId);
      if (payload.action === "dismiss") dismissed.add(payload.tmdbId);
    }
    if (payload.kind === "shortcut") {
      const { destination, evidence, showId } = payload;
      if (destination === "episode" && evidence.episodeConfirmed) episodes.add(showId);
      if (destination === "series" && evidence.seriesConfirmed) series.add(showId);
      if (destination === "search") searches.add(showId);
    }
  }
  return {
    added: range(added.size),
    dismissed: range(dismissed.size),
    verifiedEpisodePage: range(episodes.size),
    verifiedSeriesPage: range(series.size),
    searchPage: range(searches.size),
  };
}

// Use one closed window per enrollment. Never export rolling totals, individual
// observations, or the per-series rows from the private analysis.
export function contributionSummary(
  events: readonly ResearchEvent[],
  since: number,
  members: readonly number[],
) {
  const cutoff = contributionCutoff(since);
  const period = events.filter(({ at }) => at >= since && at <= cutoff);
  const { exposures } = analyzeResearch(period, cutoff, 0, members);
  const eligible = exposures.filter((view) => !view.excluded);
  const distinctSeries = {
    eligibleViewsUnder14Days: range(eligible.filter((view) => !view.mature14).length),
    eligibleViews14To29Days: range(
      eligible.filter((view) => view.mature14 && !view.mature30).length,
    ),
    eligibleViews30DaysOrMore: range(eligible.filter((view) => view.mature30).length),
    firstMarkWithin14Days: range(eligible.filter((view) => view.start14).length),
    secondMarkWithin30Days: range(eligible.filter((view) => view.continuation30).length),
    ...actionCounts(period),
  };
  if (Object.values(distinctSeries).every((count) => count === null)) return null;
  return contributionReport.parse({ version: 1, period: "first 60 days", distinctSeries });
}
