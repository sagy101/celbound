import { z } from "zod";

const id = z.int().positive();
const membership = { tmdbId: id, addedAt: z.union([z.iso.datetime(), z.iso.date()]) };
const vote = z.strictObject({
  choice: z.enum(["up", "down"]).nullable(),
  revision: z.int().nonnegative(),
});

export const actionsEvent = z.discriminatedUnion("action", [
  z.strictObject({
    kind: z.literal("actions"),
    action: z.literal("add"),
    ...membership,
    source: z.enum(["search", "direct", "discover"]),
    animeId: id.nullable(),
    progress: z.enum(["nothing", "aired", "episode"]),
  }),
  z.strictObject({
    kind: z.literal("actions"),
    action: z.literal("remove"),
    ...membership,
    manualStatus: z.enum(["paused", "dropped"]).nullable(),
    priorVote: vote,
  }),
  z.strictObject({
    kind: z.literal("actions"),
    action: z.literal("vote"),
    ...membership,
    before: vote,
    after: vote,
  }),
  z.strictObject({
    kind: z.literal("actions"),
    action: z.literal("dismiss"),
    tmdbId: id,
    animeId: id,
  }),
]);

export type ActionsEvent = z.infer<typeof actionsEvent>;
