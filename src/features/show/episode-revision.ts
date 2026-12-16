import { z } from "zod";

export const episodeRevision = z.strictObject({
  addedAt: z.string().min(1),
  season: z.int().positive(),
  episode: z.int().nonnegative(),
  changedAt: z.string().min(1).nullable(),
  undoRevision: z.uuidv4().optional(),
});
export type EpisodeRevision = z.infer<typeof episodeRevision>;
