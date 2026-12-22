import { rankingSignals } from "../preview/release";
import type { ScoreCutoff } from "../preview/ranking-scores";
import { choosePicks } from "../../domain/recommend/rank";
import type { Features } from "../../domain/taste/profile";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import { eligibleSupplement } from "./category-quality";
import { discoverCard } from "./discover-card";
import type { DiscoverCard } from "./types";

type Source = NonNullable<DiscoverCard["source"]>;

export function archiveSelection(
  releases: Anime[],
  mapping: ReadonlyMap<number, TvMapping>,
  sources: ReadonlyMap<number, Source>,
  weights: Features,
  cutoff?: ScoreCutoff,
): DiscoverCard[] {
  const candidates = releases.map((a) => ({
    ...a,
    ...rankingSignals(a, mapping.get(a.id), "archive", cutoff),
    recommendedBy: sources.get(a.id)?.title ?? null,
  }));
  const byId = new Map(candidates.map((a) => [a.id, a]));
  // Use the local selector only. An archive page never competes for a seasonal slot.
  return choosePicks(candidates, weights, "archive").map((pick) => {
    const anime = byId.get(pick.id);
    const mapped = mapping.get(pick.id);
    if (!anime || !mapped) throw Error("Unmapped archive pick");
    const source = sources.get(pick.id);
    return {
      ...discoverCard(anime, mapped, false, "archive"),
      ...pick,
      ...(!eligibleSupplement(anime, weights) && { categoryEligible: false }),
      why: pick.why === "Popular this season" ? "From an earlier season" : pick.why,
      ...(source?.title && !pick.wildcard ? { source } : {}),
    };
  });
}
