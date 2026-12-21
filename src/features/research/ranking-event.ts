import { z } from "zod";
import { seasonLimit, spreadSize } from "../discover/themes.ts";
import { rankingRun } from "../../integrations/anthropic/usage.ts";

const id = z.int().positive();
const time = z.int().nonnegative();
const token = z.tuple([id, z.number()]);
const digest = z.hash("sha256");
const pick = z.strictObject({ animeId: id, tmdbId: id, wildcard: z.boolean() });
const rank = z.enum(["local", "claude", "shorter", "unavailable"]);
const candidate = z.strictObject({
  animeId: id,
  tmdbId: id.nullable(),
  season: z.int().nullable(),
  offset: z.int().nullable(),
  mapping: z.enum(["missing", "local", "mapped", "disputed"]),
  excluded: z
    .enum(["changed", "unmapped", "dismissed", "tracked", "sequel", "duplicate"])
    .nullable(),
  connection: z.enum(["finished", "caught-up", "none"]),
  traits: z.array(token),
  affinity: z.number(),
});

// Trait indices have meaning only within one publication. No dictionary, prose or source scores.
const publication = z.strictObject({
  kind: z.literal("ranking"),
  issue: z.uuid(),
  edition: digest.nullable(),
  cutoff: time,
  publishedAt: time.optional(),
  year: id,
  quarter: z.enum(["WINTER", "SPRING", "SUMMER", "FALL"]),
  build: z
    .string()
    .regex(/^[a-zA-Z0-9._+-]{1,80}$/)
    .nullable(),
  policy: z.literal([1, 2, 3]),
  catalog: z.array(candidate),
  weights: z.array(token),
  context: z.array(token),
  preferences: z.array(token).max(16),
  pool: z.array(id),
  stale: z.array(id),
  // All policies preserve the original single-spread comparison in replay.
  local: z.array(id).max(spreadSize),
  slots: z.array(id).max(30),
  generated: z.array(id).max(seasonLimit),
  ranking: rank,
  served: rank,
  picks: z.array(pick).max(seasonLimit),
  sequels: z.array(pick),
  upcoming: z.array(pick),
  attempt: z
    .strictObject({
      source: z.enum(["request", "pending", "cached", "cooldown", "unknown"]),
      started: time.nullable(),
      fingerprint: digest.nullable(),
      prompt: digest,
      model: z.string().regex(/^[a-z0-9.-]+$/),
      effort: z.enum(["low", "medium", "high"]),
      order: z.array(id).max(30).nullable(),
      retained: z.boolean(),
      run: rankingRun.optional(),
    })
    .refine((attempt) => !attempt.run || attempt.source === "request")
    .nullable(),
});

// A later spread is a publication, never proof the reader saw a card.
// Preserve older evidence and validate the expanded order after late exclusions.
export const rankingEvent = publication.refine(({ policy, generated, picks, stale }) => {
  if (policy === 1) return generated.length <= spreadSize && picks.length <= spreadSize;
  const published = generated.filter((id) => !stale.includes(id));
  return (
    new Set(generated).size === generated.length &&
    published.length === picks.length &&
    picks.every((pick, i) => pick.animeId === published[i])
  );
});
export type RankingEvent = z.infer<typeof rankingEvent>;
