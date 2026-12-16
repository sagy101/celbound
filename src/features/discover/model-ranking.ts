import type { Candidate } from "../../domain/recommend/rank";
import type { Features } from "../../domain/taste/profile";
import { getDatabase } from "../../db/client";
import type { calendarSeasons } from "../../integrations/anilist/client";
import type { TvMapping } from "../../integrations/idmap/client";
import { lookupOrder } from "./model-cache";
import { selectSeason, type RankingTrace } from "./season-selection";

export function createSeasonRanker(database = getDatabase) {
  const orderFor = lookupOrder(database);
  return (
    candidates: readonly Candidate[],
    weights: Features,
    mapping?: ReadonlyMap<number, TvMapping>,
    season?: ReturnType<typeof calendarSeasons>[0],
    trace?: RankingTrace,
  ) => {
    const key = process.env.Claude_API_KEY?.trim();
    return selectSeason(
      candidates,
      weights,
      key ? (input, ids) => orderFor(key, input, ids, mapping, season, trace) : undefined,
      trace,
    );
  };
}
export const rankSeason = createSeasonRanker();
