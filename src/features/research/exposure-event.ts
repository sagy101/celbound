import {
  categoryLimit,
  categoryTarget,
  themes,
  spreadSize,
  seasonLimit,
} from "../discover/themes.ts";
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

export const exposureCard = z.strictObject({
  animeId: z.int().positive(),
  tmdbId: z.int().positive(),
  wildcard: z.boolean(),
  localFill: z.literal(true).optional(),
  categoryOnly: z.literal(true).optional(),
});
// The appended local supplements do not expand the For You ranking.
function withinBudget(cards: z.infer<typeof exposureCard>[]) {
  const first = cards.findIndex((c) => c.categoryOnly);
  if (first < 0) return cards.length <= seasonLimit;
  return (
    first <= seasonLimit &&
    cards.length - first <= categoryLimit &&
    cards.slice(first).every((c) => c.categoryOnly && c.localFill)
  );
}
export const publishedSeason = z
  .array(exposureCard)
  .max(seasonLimit + categoryLimit)
  .refine(withinBudget);
export const archiveLimit = 50;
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
      z.strictObject({ type: z.literal("published"), cards: z.array(exposureCard).nonempty() }),
      z.strictObject({
        type: z.enum(["surfaced", "revealed", "revised"]),
        cards: z.array(exposureCard.extend({ publishedPosition: position })),
        lead: z.boolean(),
        spread: seasonSpread.optional(),
        limit: position.nullable(),
        filtered: z.boolean(),
      }),
      exposureCard.extend({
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
      if (cards.some((c) => c.localFill ?? c.categoryOnly)) return false;
      if (!("spread" in observation)) return true;
      if (
        section !== "archive" ||
        !observation.spread ||
        observation.spread.theme === "For You" ||
        observation.spread.page !== 1 ||
        observation.lead
      )
        return false;
      return "cards" in observation
        ? observation.type !== "revealed" &&
            observation.filtered &&
            observation.limit === null &&
            observation.cards.length <= categoryTarget &&
            observation.cards.every(
              (c, i) => c.publishedPosition >= i + 1 && c.publishedPosition <= archiveLimit,
            )
        : observation.position <= categoryTarget &&
            observation.publishedPosition <= archiveLimit &&
            observation.publishedPosition >= observation.position;
    }
    if (observation.type === "published") return withinBudget(observation.cards);
    const { spread } = observation;
    const offset = ((spread?.page ?? 1) - 1) * spreadSize;
    const placed = (
      card: z.infer<typeof exposureCard> & { publishedPosition: number },
      slot: number,
    ) => {
      if (card.publishedPosition < slot + offset) return false;
      if (!card.categoryOnly) return card.publishedPosition <= seasonLimit;
      return (
        card.localFill &&
        !!spread &&
        spread.theme !== "For You" &&
        spread.page === 1 &&
        card.publishedPosition <= seasonLimit + categoryLimit &&
        slot <= categoryTarget
      );
    };
    if ("cards" in observation) {
      const { cards } = observation;
      return (
        cards.length <= spreadSize &&
        (!cards.some((c) => c.categoryOnly) ||
          (cards.length <= categoryTarget && withinBudget(cards))) &&
        cards.every((card, i) => placed(card, i + 1))
      );
    }
    return observation.position <= spreadSize && placed(observation, observation.position);
  });

export type ExposureEvent = z.infer<typeof exposureEvent>;
