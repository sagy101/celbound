import { rankingScoreLifetime } from "../../../domain/recommend/quality.ts";
import { z } from "zod";

const id = z.int().positive();
const instant = z.int().nonnegative();
const trait = z.string().regex(/^(Tag|Genre|Studio|Source|Format|Length): .{1,80}$/);
const features = z.record(trait, z.number().min(0).max(1));
const event = z
  .strictObject({
    key: z.string().min(1),
    source: z.enum(["manual", "vote", "dismiss", "add"]),
    family: id.optional(),
    manualKind: z.enum(["finished", "early_drop"]).optional(),
    features,
    at: instant,
    weight: z.number(),
  })
  .refine(
    (e) =>
      !e.manualKind ||
      (e.source === "manual" && (e.manualKind === "finished" ? e.weight > 0 : e.weight < 0)),
    "Invalid manual evidence",
  );
const candidate = z.strictObject({
  id,
  tmdbId: id.nullable(),
  genres: z.array(z.string().min(1)),
  features,
  quality: z.number().min(0).max(100),
  anilistAt: instant.optional(),
  popularity: z.int().nonnegative(),
  recommended: z.boolean(),
  connection: z.enum(["finished", "caught-up", "unknown", "none"]).optional(),
  mal: z
    .strictObject({ mean: z.number().min(1).max(10), votes: z.int().positive(), at: instant })
    .optional(),
});
const record = z.strictObject({
  caseId: id,
  // Older snapshots may contain MAL observations for comparisons only.
  qualityPolicy: z.literal("mal-first-v1").optional(),
  cutoff: instant,
  publishedAt: instant.optional(),
  candidates: z.array(candidate),
  events: z.array(event),
  context: z.record(trait, z.number()).optional(),
  // Catalog and exclusions are frozen before selection. Stale marks a late exclusion at publication.
  library: z.array(id),
  dismissed: z.array(id),
  sequels: z.array(id),
  stale: z.array(id),
});
export function eligibleFor(s: z.infer<typeof record>, c: z.infer<typeof candidate>) {
  return (
    c.tmdbId !== null &&
    !s.library.includes(c.tmdbId) &&
    !s.dismissed.includes(c.id) &&
    !s.sequels.includes(c.id)
  );
}
export const snapshot = record.refine((s) => {
  if (!s.qualityPolicy) return true;
  const scored = s.candidates.filter((c) => c.mal);
  return (
    scored.length > 0 &&
    scored.every(
      (c) =>
        c.mal &&
        c.mal.at <= s.cutoff &&
        s.cutoff - c.mal.at < rankingScoreLifetime &&
        eligibleFor(s, c),
    )
  );
}, "Invalid ranking observation");
