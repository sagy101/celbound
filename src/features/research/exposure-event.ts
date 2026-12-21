import { themes, spreadSize, seasonLimit } from "../discover/themes.ts";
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
  localFill: z.literal(true).optional(),
});
const position = z.int().positive();

export const seasonSpread = z.strictObject({
  theme: z.enum(themes),
  page: z
    .int()
    .min(1)
    .max(seasonLimit / spreadSize),
});

export const exposureEvent = z
  .strictObject({
    kind: z.literal("exposure"),
    issue: z.uuid(),
    section: z.enum(["picks", "sequels", "upcoming", "archive"]),
    observation: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("published"), cards: z.array(card).nonempty() }),
      z.strictObject({
        type: z.enum(["surfaced", "revealed", "revised"]),
        cards: z.array(card.extend({ publishedPosition: position })),
        lead: z.boolean(),
        spread: seasonSpread.optional(),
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
        spread: seasonSpread.optional(),
      }),
    ]),
  })
  .refine(({ section, observation }) => {
    if (section !== "picks") {
      const cards = "cards" in observation ? observation.cards : [observation];
      return !("spread" in observation) && !cards.some((c) => c.localFill);
    }
    if (observation.type === "published") return observation.cards.length <= seasonLimit;
    const offset = ((observation.spread?.page ?? 1) - 1) * spreadSize;
    const placed = (rank: number, slot: number) => rank <= seasonLimit && rank >= slot + offset;
    if ("cards" in observation)
      return (
        observation.cards.length <= spreadSize &&
        observation.cards.every((card, i) => placed(card.publishedPosition, i + 1))
      );
    return (
      observation.position <= spreadSize &&
      placed(observation.publishedPosition, observation.position)
    );
  });

export type ExposureEvent = z.infer<typeof exposureEvent>;
