import { z } from "zod";

export const streamingEvent = z.strictObject({
  kind: z.literal("streaming"),
  tmdbId: z.int().positive(),
  observation: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("open") }),
    z
      .strictObject({
        action: z.literal("listings"),
        scope: z.enum(["series", "season"]),
        outcome: z.enum(["listed", "unlisted", "error"]),
        subscriptionMatch: z.boolean().nullable(),
      })
      .refine((o) => o.outcome === "listed" || o.subscriptionMatch === null),
    z.strictObject({
      action: z.literal("link"),
      destination: z.enum(["provider", "guide", "series-search", "episode-search"]),
    }),
  ]),
});
export type StreamingEvent = z.infer<typeof streamingEvent>;
