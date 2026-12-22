import { z } from "zod";

// Record the decision path without copying site, title, URL or page data.
export const shortcutObservation = z.strictObject({
  method: z.enum(["title", "episode", "featured"]),
  reads: z.int().min(0).max(6),
  aliasTried: z.boolean(),
  episodeLink: z.boolean(),
  selectorTried: z.boolean(),
  seriesConfirmed: z.boolean(),
  episodeConfirmed: z.boolean(),
  reason: z.enum([
    "episode",
    "series",
    "ambiguous-edition",
    "competing-episodes",
    "alternate-numbering",
    "selector-conflict",
    "missing-episode",
    "unverified-episode",
    "unverified-series",
    "no-response",
    "ineligible-feature",
    "no-feature",
    "request-limit",
    "timeout",
  ]),
});
export type ShortcutObservation = z.infer<typeof shortcutObservation>;
