import { z } from "zod";
import { snapshot } from "../discover/evaluation/snapshot-schema.ts";
import { providerTitle } from "./provider-event.ts";

const id = z.int().positive();
const digest = z.hash("sha256");

// Reuse the pilot format. Only provider traits and genres may contain labels.
// Reject the entire replay if normalization would change a selection input.
function label(text: string) {
  return providerTitle.safeParse(text).data === text;
}
const beforeView = snapshot
  .safeExtend({
    publishedAt: z.int().nonnegative(),
  })
  .refine(
    (s) =>
      s.cutoff <= s.publishedAt &&
      s.events.every(
        (e, i) =>
          e.key === String(i) &&
          e.at <= s.cutoff &&
          e.family === undefined &&
          Object.keys(e.features).every(label),
      ) &&
      Object.keys(s.context ?? {}).every(label) &&
      s.candidates.every(
        (c) =>
          (c.mal === undefined || s.qualityPolicy === "mal-first-v1") &&
          (c.anilistAt === undefined || c.anilistAt <= s.cutoff) &&
          c.genres.every(label) &&
          Object.keys(c.features).every(label),
      ),
  );

export const replayEvent = z.strictObject({
  kind: z.literal("replay"),
  issue: z.uuid(),
  edition: digest,
  snapshot: beforeView,
  mapping: z.array(z.tuple([id, id])).max(500),
  local: z.array(id).max(6),
  slots: z.array(id).min(2).max(30),
  input: digest,
  signature: digest,
});
export type ReplayEvent = z.infer<typeof replayEvent>;
