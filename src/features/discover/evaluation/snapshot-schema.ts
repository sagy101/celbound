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
export const snapshot = z.strictObject({
  caseId: id,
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
