import { z } from "zod";
import {
  searchContainers,
  searchReasons,
  searchResolutions,
} from "../../domain/playback/diagnostics.ts";

const candidate = z.strictObject({
  rank: z.int().positive(),
  container: z.enum(searchContainers),
  reason: z.enum(searchReasons),
  resolution: z.enum(searchResolutions),
});

export const cinemaSearchEvent = z
  .strictObject({
    kind: z.literal("cinema-search"),
    tmdbId: z.int().positive(),
    episodeId: z.int().positive(),
    season: z.int().positive(),
    episode: z.int().positive(),
    intent: z.enum(["episode", "queue"]),
    outcome: z.enum(["matches", "empty", "unmapped", "unavailable", "cancelled"]),
    total: z.int().min(0).max(500),
    accepted: z.int().nonnegative(),
    candidates: z.array(candidate).max(5),
  })
  .refine(({ outcome, total, accepted, candidates }) => {
    if (accepted > total || candidates.length !== Math.min(5, total)) return false;
    const hasMatches = accepted > 0;
    if ((outcome === "matches") !== hasMatches) return false;
    if (total > 0 && outcome !== "matches" && outcome !== "empty") return false;

    let previous = 0;
    let sampledAccepted = 0;
    for (const { rank, reason } of candidates) {
      if (rank <= previous || rank > total) return false;
      previous = rank;
      if (reason === "accepted") sampledAccepted++;
    }
    const sampledRejected = candidates.length - sampledAccepted;
    return sampledAccepted <= accepted && sampledRejected <= total - accepted;
  });
