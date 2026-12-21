import { z } from "zod";
import { animeTraits } from "../../integrations/anilist/traits.ts";

const id = z.int().positive();
const count = z.int().nonnegative();
const text = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !/[<>\\/]/u.test(value))
  .refine(
    (value) =>
      !/\b(?:https?:|www\.|data:|file:|mailto:|bearer\s|sk-ant-|api[_-]?key\s*[:=]|token\s*[:=])/iu.test(
        value,
      ),
  );
export const providerTitle = text.max(300).refine((value) => !/\p{Cc}/u.test(value));
export const providerSynopsis = text
  .max(4096)
  .refine((value) => !/\p{Cc}/u.test(value.replace(/[\n\r]/gu, "")));
const title = providerTitle.nullable();
const details = {
  title,
  originalTitle: title,
  synopsis: providerSynopsis.nullable(),
  score: z.number().min(0).max(10).nullable(),
  votes: count.nullable(),
};
// Keep the date as precise as the catalog allows.
const releaseDate = z
  .union([z.iso.date(), z.string().regex(/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/u)])
  .refine((date) => !date.startsWith("0000"));
const releaseMetadata = z.strictObject({
  releaseDate: releaseDate.nullable(),
  traits: animeTraits.optional(),
});
const candidate = z.strictObject({
  animeId: id,
  title,
  originalTitle: title,
  synopsis: z.null(),
  score: z.number().positive().max(100).nullable(),
  scoreObservedAt: count.nullable(),
  votes: z.null(),
  popularity: count.nullable(),
  // Older seasonal observations omit the release evidence.
  ...releaseMetadata.partial().shape,
});

export const providerEvent = z.discriminatedUnion("provider", [
  z
    .strictObject({
      kind: z.literal("provider"),
      provider: z.literal("anilist"),
      issue: z.uuid(),
      observedAt: count,
      candidates: z.array(candidate).max(500),
      omitted: count,
    })
    .refine(({ candidates, observedAt }) =>
      candidates.every(
        (row) =>
          row.scoreObservedAt === null || (row.score !== null && row.scoreObservedAt <= observedAt),
      ),
    ),
  z.strictObject({
    kind: z.literal("provider"),
    provider: z.literal("anilist-archive"),
    section: z.literal("archive"),
    issue: z.uuid(),
    observedAt: count,
    candidates: z
      .array(releaseMetadata.extend({ animeId: id }))
      .min(1)
      .max(50),
  }),
  z
    .strictObject({
      kind: z.literal("provider"),
      provider: z.literal("tmdb"),
      observedAt: count,
      tmdbId: id,
      occasion: z.enum(["add", "refresh"]),
      ...details,
    })
    .refine(({ score, votes }) => score === null || !!votes),
  z
    .strictObject({
      kind: z.literal("provider"),
      provider: z.literal("mal"),
      observedAt: count,
      tmdbId: id,
      animeId: id,
      malId: id,
      section: z.enum(["seasonal", "archive"]),
      releaseDate: z.iso.date(),
      state: z.enum(["verified", "unscored", "mismatch", "unavailable"]),
      ...details,
      englishTitle: title,
    })
    .refine((row) => {
      if (row.state === "verified") return row.score !== null && row.score >= 1 && !!row.votes;
      if (row.score !== null) return false;
      return (
        row.state === "unscored" ||
        (row.votes === null &&
          row.title === null &&
          row.englishTitle === null &&
          row.originalTitle === null &&
          row.synopsis === null)
      );
    }),
]);

export type ProviderEvent = z.infer<typeof providerEvent>;
