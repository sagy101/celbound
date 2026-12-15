import { z } from "zod";
import type { LibraryShow } from "../show/types";
import { seasonTarget } from "./season-listings";
import { episodeOptions, viewingTarget } from "./viewing-target";

const choice = z.strictObject({
  id: z.int().positive(),
  number: z.int().positive(),
  addedAt: z.string().min(1),
});
export type EpisodeChoice = z.infer<typeof choice>;
export const episodeRequest = seasonTarget
  .partial({ season: true })
  .extend({ choice: choice.optional() })
  .refine((input) => !input.choice || input.season !== undefined);

export function requestedTarget(
  show: LibraryShow | null,
  today: string,
  input: z.infer<typeof episodeRequest>,
) {
  if (show?.tmdbId !== input.id) return null;
  const { season, choice } = input;
  if (choice) {
    if (season === undefined || show.addedAt !== choice.addedAt) return null;
    const options = episodeOptions(show, today, season);
    if (!options.some((row) => row.id === choice.id && row.number === choice.number)) return null;
  }
  return viewingTarget(show, today, season, choice?.id);
}
