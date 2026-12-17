import { z } from "zod";
import { episodeRevision } from "../show/episode-revision";

const id = z.int().positive();
export const targetSchema = episodeRevision
  .pick({ addedAt: true, season: true, episode: true })
  .extend({
    showId: id,
    episodeId: id,
    intent: z.enum(["episode", "queue"]),
  });
export const choiceSchema = z.strictObject({
  target: targetSchema.extend({
    changedAt: episodeRevision.shape.changedAt,
    undoRevision: z.uuidv4().nullable(),
  }),
  hash: z.string().regex(/^[a-f0-9]{40}$/),
  fileIndex: z.int().nonnegative(),
  bytes: id.nullable(),
  issued: id,
  proof: z.hash("sha256"),
});
export type Choice = z.infer<typeof choiceSchema>;
