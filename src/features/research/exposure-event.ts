import { z } from "zod";

// A second request after an iframe response does not establish any playback.
export const trailerInteractions = [
  "play",
  "trailer-frame",
  "trailer-timeout",
  "trailer-replay",
  "trailer-external",
] as const;
export type TrailerInteraction = (typeof trailerInteractions)[number];

const card = z.strictObject({
  animeId: z.int().positive(),
  tmdbId: z.int().positive(),
  wildcard: z.boolean(),
});
const position = z.int().positive();

export const exposureEvent = z.strictObject({
  kind: z.literal("exposure"),
  issue: z.uuid(),
  section: z.enum(["picks", "sequels", "upcoming", "archive"]),
  observation: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("published"), cards: z.array(card).nonempty() }),
    z.strictObject({
      type: z.enum(["surfaced", "revealed", "revised"]),
      cards: z.array(card.extend({ publishedPosition: position })),
      lead: z.boolean(),
      limit: position.nullable(),
      filtered: z.boolean(),
    }),
    card.extend({
      type: z.enum([
        "dwell",
        "action",
        "preview",
        "browse",
        ...trailerInteractions,
        "about",
        "explanation",
      ]),
      position,
      publishedPosition: position,
      lead: z.boolean(),
    }),
  ]),
});

export type ExposureEvent = z.infer<typeof exposureEvent>;
