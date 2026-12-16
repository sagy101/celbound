import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tmdbConfigured } from "../../integrations/tmdb/client";
import { undoTab } from "../show/undo-tab";
import { undoWatchChange } from "../show/watch-undo";
import { watchFromHome } from "./watch-from-home";
import { warmCatalog } from "../discover/catalog";
import { readHomeFeed } from "./read-feed";
import { previousVisit, visitSummary } from "./visit";

export const homeFeed = createServerFn({ method: "GET" }).handler(() => {
  const today = new Date().toISOString().slice(0, 10);
  const { previous, needsVisit } = visitSummary(today);
  const feed = readHomeFeed(today, previous);
  const catalogConfigured = tmdbConfigured();
  if (catalogConfigured && !feed.empty) warmCatalog();
  return { ...feed, needsVisit, catalogConfigured };
});
export const recordVisit = createServerFn({ method: "POST" }).handler(() => {
  previousVisit(new Date().toISOString().slice(0, 10));
});

export const watch = createServerFn({ method: "POST" })
  .validator(
    z.union([
      z.int().positive(),
      z.strictObject({
        episodeId: z.int().positive(),
        expected: z
          .strictObject({
            showId: z.int().positive(),
            addedAt: z.string().min(1),
            season: z.int().positive(),
            episode: z.int().nonnegative(),
            changedAt: z.string().min(1).nullable(),
            undoRevision: z.uuidv4().optional(),
          })
          .optional(),
      }),
    ]),
  )
  .handler(({ data }) => watchFromHome(data));

export const undoHomeWatch = createServerFn({ method: "POST" })
  .middleware([undoTab])
  .validator(z.string().min(1).max(100))
  .handler(({ data, context }) => undoWatchChange(data, undefined, context.undoTab));
