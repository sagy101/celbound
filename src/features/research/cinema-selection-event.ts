import { z } from "zod";
import { searchContainers, searchResolutions } from "../../domain/playback/diagnostics.ts";

const choice = z.strictObject({
  rank: z.int().positive(),
  reportedSeeders: z.int().nonnegative().nullable(),
  resolution: z.enum(searchResolutions),
  container: z.enum(searchContainers),
});

export const cinemaSelectionEvent = z
  .strictObject({
    kind: z.literal("cinema-selection"),
    tmdbId: z.int().positive(),
    episodeId: z.int().positive(),
    season: z.int().positive(),
    episode: z.int().positive(),
    intent: z.enum(["episode", "queue"]),
    action: z.enum(["ready", "preparable"]),
    picked: z.int().positive().nullable(),
    ready: z.int().nonnegative(),
    cached: z.null(),
    choices: z.array(choice).max(3),
  })
  .refine(
    ({ action, ready, picked, choices }) =>
      ready === (action === "ready" ? choices.length : 0) &&
      (picked === null || picked <= choices.length) &&
      choices.every(({ rank }, index) => rank === index + 1),
  );
