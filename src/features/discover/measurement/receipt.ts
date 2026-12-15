import { z } from "zod";

const method = z.enum(["local", "claude"]);
const position = z.int().min(1).max(50);
export const view = z
  .strictObject({
    at: z.int().nonnegative(),
    tmdbId: z.int().positive(),
    section: z.enum(["picks", "archive"]),
    position,
    lead: z.boolean(),
    issue: z.string().regex(/^\d{4}-\d\d-\d\d\/[0-9a-f]{64}$/),
    publishedPosition: position,
    requested: method,
    served: method,
    fallback: z.enum(["unavailable", "shorter"]).nullable(),
    kind: z.enum(["dwell", "action"]),
    ambiguous: z.literal(true).optional(),
  })
  .refine((r) =>
    r.section === "picks"
      ? r.publishedPosition <= 6
      : !r.lead && r.requested === "local" && r.served === "local" && !r.fallback,
  );
export type View = z.infer<typeof view>;

// Preserve the original seasonal keys and the final series ID used by follow-up.
export function receiptKey(v: View) {
  return v.issue.slice(0, 10) + (v.section === "archive" ? "/archive/" : "/") + String(v.tmdbId);
}

// Only the placement actually seen can affect credit. Two aliases may share a series.
export function conflict(a: View, b: View) {
  return (
    a.requested !== b.requested ||
    a.fallback !== b.fallback ||
    a.position !== b.position ||
    a.lead !== b.lead
  );
}
