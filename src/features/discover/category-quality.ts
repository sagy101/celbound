import { qualityFor } from "../../domain/recommend/quality";
import type { Candidate } from "../../domain/recommend/rank";
import { affinity, type Features } from "../../domain/taste/profile";

// An unrated release can still fit. The quality score uses the same verified
// MAL evidence and AniList fallback as the main ranking.
export function eligibleSupplement(candidate: Candidate, weights: Features) {
  const unrated = candidate.rankingQuality === undefined && candidate.quality === 0;
  return (unrated || qualityFor(candidate) >= 60) && affinity(weights, candidate.features) >= 0;
}
