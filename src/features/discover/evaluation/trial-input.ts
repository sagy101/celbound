import { z } from "zod";

const id = z.int().positive();
const instant = z.int().nonnegative().max(8_640_000_000_000_000);
const view = {
  id,
  tmdbId: id,
  at: instant,
  position: id.max(6),
  lead: z.boolean(),
  foreground: z.boolean(),
  priorWatches: z.literal(0),
};
const exposure = z.discriminatedUnion("kind", [
  z.strictObject({ ...view, kind: z.literal("action") }),
  z.strictObject({
    ...view,
    kind: z.literal("dwell"),
    visibleFraction: z.number().min(0).max(1),
    continuousMs: z.int().nonnegative(),
  }),
]);
const arm = z.enum(["local", "claude"]);
export const trialEdition = z.strictObject({
  issue: id,
  publishedAt: instant,
  assigned: arm,
  served: arm,
  fallback: z.enum(["unavailable", "shorter"]).nullable(),
  views: z.array(exposure),
});
const episode = {
  at: instant,
  source: z.literal("manual"),
  action: z.literal("episode"),
  seasonNumber: id,
  episodeNumber: id,
  undone: z.literal(false),
};
const outcome = z.strictObject({
  tmdbId: id,
  followedThrough: instant,
  start: z.strictObject({ ...episode, priorWatches: z.literal(0) }).nullable(),
  continuation: z.strictObject({ ...episode, priorWatches: z.literal(1) }).nullable(),
  addedAt: instant.nullable(),
  dismissedAt: instant.nullable(),
  earlyDropAt: instant.nullable(),
});
export const trialInput = z.strictObject({
  version: z.literal(1),
  source: z.literal("synthetic"),
  asOf: instant,
  pairs: z.array(z.tuple([trialEdition, trialEdition])).min(1),
  outcomes: z.array(outcome),
});

type Edition = z.infer<typeof trialEdition>;
type Outcome = z.infer<typeof outcome>;
type Exposure = z.infer<typeof exposure>;

export function checkEdition(e: Edition, asOf: number) {
  if (new Set(e.views.map((v) => v.tmdbId)).size > 6) throw Error("Too many seasonal picks");
  if (e.publishedAt > asOf) throw Error("Future edition");
  if (e.fallback ? e.assigned !== "claude" || e.served !== "local" : e.assigned !== e.served)
    throw Error("Inconsistent assigned and served methods");
}

// Only a verified schedule defines the next eligible publication. Check
// the full slate before a repeat or an unqualified view can be filtered out.
export const finalViewWindowMs = 86_400_000;
export function checkViewWindow(edition: Edition, next?: Pick<Edition, "publishedAt">) {
  const closes = next?.publishedAt ?? edition.publishedAt + finalViewWindowMs;
  if (edition.views.some((view) => view.at >= closes))
    throw Error("View outside scheduled edition");
}

export function qualified(v: Exposure, publishedAt: number, asOf: number) {
  const start = v.kind === "dwell" ? v.at - v.continuousMs : v.at;
  if (start < publishedAt || v.at > asOf || (v.lead && v.position !== 1))
    throw Error("Invalid exposure time or position");
  return (
    v.foreground && (v.kind === "action" || (v.continuousMs >= 1000 && v.visibleFraction >= 0.5))
  );
}

export function checkOutcome(o: Outcome, seen: number, asOf: number) {
  const { followedThrough, start, continuation } = o;
  if (followedThrough < seen || followedThrough > asOf) throw Error("Invalid follow-up");
  for (const at of [start?.at, continuation?.at, o.addedAt, o.dismissedAt, o.earlyDropAt])
    if (at != null && (at <= seen || at > followedThrough))
      throw Error("Outcome outside follow-up");
  if (
    continuation &&
    (!start ||
      continuation.at <= start.at ||
      (continuation.seasonNumber === start.seasonNumber &&
        continuation.episodeNumber === start.episodeNumber))
  )
    throw Error("Continuation requires a distinct later episode");
}
