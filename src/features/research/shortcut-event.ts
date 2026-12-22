import { z } from "zod";
import { shortcutObservation } from "../../lib/shortcut-observation.ts";

export const shortcutConsent = z.strictObject({
  kind: z.literal("shortcut-consent"),
  enabled: z.boolean(),
});

const coordinate = z.int().positive();
export const shortcutEvent = z
  .strictObject({
    kind: z.literal("shortcut"),
    showId: coordinate,
    season: coordinate.optional(),
    episode: coordinate.optional(),
    destination: z.enum(["episode", "series", "choices", "search", "homepage"]),
    evidence: shortcutObservation,
  })
  .refine(
    ({ season, episode, destination }) =>
      (season === undefined) === (episode === undefined) &&
      (destination !== "episode" || episode !== undefined),
  );
export type ShortcutResult = Omit<z.infer<typeof shortcutEvent>, "kind">;
