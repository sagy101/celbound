import { z } from "zod";

const revision = z.int().nonnegative();
const instant = revision.max(8640000000000000);
const choices = {
  archive: z.boolean(),
  interactions: z.boolean(),
  providers: z.boolean().optional(),
  days: z.union([z.literal(90), z.literal(180)]),
};
export const researchChange = z.discriminatedUnion("action", [
  z
    .strictObject({
      action: z.literal("start"),
      revision,
      ...choices,
      cinema: z.boolean().optional(),
      cinemaSearch: z.boolean().optional(),
    })
    .refine((data) => !data.cinemaSearch || data.cinema === true),
  z.strictObject({ action: z.enum(["stop", "delete"]), revision }),
]);
export type ResearchChange = z.infer<typeof researchChange>;
export const scope = z.enum([
  "library",
  "archive",
  "interactions",
  "seasonal",
  "providers",
  "cinema",
]);
export type Scope = z.infer<typeof scope>;
const period = z
  .strictObject({
    ...choices,
    id: z.uuid(),
    since: instant,
    until: instant.nullable(),
    expiresAt: instant,
    notice: z.literal(1),
    gaps: revision,
    count: revision,
    bytes: revision.optional(),
    members: z.array(z.int().positive()).optional(),
  })
  .refine(
    (p) =>
      p.expiresAt === p.since + p.days * 86400000 &&
      (p.until === null || (p.until >= p.since && p.until <= p.expiresAt)),
  );
export const researchControl = z
  .strictObject({
    revision,
    binding: z.uuid(),
    intervals: z.array(period).max(128),
  })
  .refine(
    (c) =>
      c.intervals.filter((p) => p.until === null).length <= 1 &&
      new Set(c.intervals.map((p) => p.id)).size === c.intervals.length,
  );
export type ResearchControl = z.infer<typeof researchControl>;
export type ResearchStatus = Pick<ResearchControl, "revision"> &
  Pick<
    z.infer<typeof period>,
    "days" | "providers" | "archive" | "interactions" | "gaps" | "count"
  > & {
    cinema?: boolean;
    cinemaSearch?: boolean;
    active: boolean;
    since: number | null;
    expiresAt: number | null;
    lastAt: number | null;
    editions: number;
    viewsUnder14: number;
    viewsUnder30: number;
  };
