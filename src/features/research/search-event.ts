import { z } from "zod";

export const searchEvent = z.strictObject({
  kind: z.literal("search"),
  tmdbId: z.int().positive(),
  surface: z.enum(["library", "catalog"]),
  rank: z.int().positive(),
  selection: z.enum(["guide", "preview", "quick-add"]),
});

export type SearchEvent = z.infer<typeof searchEvent>;
