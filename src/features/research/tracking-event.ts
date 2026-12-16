import { z } from "zod";

const count = z.int().nonnegative();
const manual = z.enum(["paused", "dropped"]).nullable();
const timestamp = z.union([z.iso.datetime(), z.iso.date()]);
const mark = z.strictObject({
  watched: z.boolean(),
  source: z.enum(["manual", "import", "crunchyroll"]),
  revision: timestamp,
});
const change = z.strictObject({
  episodeId: z.int().positive(),
  seasonNumber: count,
  episodeNumber: count,
  active: z.boolean(),
  airDate: z.iso.date().nullable(),
  runtime: z.int().positive().nullable(),
  before: mark.nullable(),
  after: mark.nullable(),
});

const season = z.strictObject({
  seasonNumber: z.int().positive(),
  regular: z.int().positive(),
  aired: count,
  watched: count,
  latestAirDate: z.iso.date().nullable(),
  knownRuntime: count,
  knownDates: count,
  episodeSetHash: z.hash("sha256"),
});

export const trackingEvent = z
  .strictObject({
    kind: z.literal("tracking"),
    tmdbId: z.int().positive(),
    addedAt: timestamp,
    actionAt: count,
    gesture: z.enum(["single", "season", "through", "initialize", "undo", "status", "catalog"]),
    changes: z.array(change),
    priorStatus: manual,
    currentStatus: manual,
    priorWatches: count,
    watched: count,
    regular: count,
    aired: count,
    backlog: count,
    latestAirDate: z.iso.date().nullable(),
    ended: z.boolean(),
    seasons: z.array(season),
    catalogBefore: z
      .strictObject({
        regular: count,
        aired: count,
        backlog: count,
        ended: z.boolean(),
      })
      .optional(),
  })
  .refine(
    (event) =>
      (event.gesture === "catalog") === (event.catalogBefore !== undefined) &&
      (event.gesture === "catalog" || event.gesture === "status") === (event.changes.length === 0),
  );
export type TrackingEvent = z.infer<typeof trackingEvent>;
