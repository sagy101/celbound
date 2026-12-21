import { aniListEnabled } from "../../integrations/anilist/client";
import { shortcutStatus } from "../settings/preferences.server";
import { interval } from "../research/store.server";
import { recordSearchChoice, searchGrants } from "../search/choice.server";
import { searchChoice } from "../search/choice";
import { tmdbAvailability, tmdbConfigured } from "../../integrations/tmdb/client";
import { changeSpine } from "./spine";
import { episodeRevision } from "./episode-revision";
import { changeEpisode } from "./tracking";
import { editShow, readEditor } from "./edit-revision";
import { setFinishVote } from "./finish-votes";
import { undoTab } from "./undo-tab";
import { undoWatchChange } from "./watch-undo";
import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { librarySnapshot, listLibraryCards, listSearchTitles } from "./library-views";
import {
  addWithReceipt,
  markUpTo,
  previewSeasons,
  refreshShow,
  removeShow,
  searchTMDB,
  setManualStatus,
  setSeasonWatched,
  trackedTrailer,
} from "./server";

const id = z.int().positive();
const season = z.int().nonnegative();
const mark = z.object({ episodeId: id, watched: z.boolean() });
const range = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nothing") }),
  z.object({ kind: z.literal("aired") }),
  z.object({ kind: z.literal("episode"), seasonNumber: id, episodeNumber: id }),
]);
const batch = { guideRevision: z.hash("sha256"), marks: z.array(z.string().nullable()) };
const change = z.discriminatedUnion("kind", [
  mark.extend({ kind: z.literal("episode") }),
  z.object({ kind: z.literal("season"), seasonNumber: season, watched: z.boolean() }),
  z.object({ kind: z.literal("upTo"), seasonNumber: id, episodeNumber: id }),
  z.object({ kind: z.literal("restore"), token: z.string().min(1).max(100) }),
  z.object({ kind: z.literal("status"), status: z.enum(["paused", "dropped"]).nullable() }),
  z.object({ kind: z.literal("remove") }),
  z.object({ kind: z.literal("refresh") }),
]);

const shelfRequest = createMiddleware().server(({ request, next }) =>
  next({ context: { shelfRevision: request.headers.get("x-celbound-shelf") } }),
);
export const loadLibraryCards = createServerFn({ method: "GET" })
  .middleware([shelfRequest])
  .handler(({ context }) => {
    // Already-open clients and direct page requests expect a list.
    return context.shelfRevision ? librarySnapshot(context.shelfRevision) : listLibraryCards();
  });
export const changeSpineEpisode = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      showId: id,
      episodeId: id,
      watched: z.boolean(),
      expected: episodeRevision,
    }),
  )
  .handler(({ data }) => changeSpine(data.showId, data.episodeId, data.watched, data.expected));
export const loadSearchTitles = createServerFn({ method: "GET" }).handler(() => ({
  shows: searchGrants(listSearchTitles(), "library", interval("interactions")),
  catalog: tmdbAvailability(),
  editionEnabled: aniListEnabled(),
}));
export const loadShow = createServerFn({ method: "GET" })
  .validator(id)
  .handler(({ data }) => {
    const catalogConfigured = tmdbConfigured();
    return {
      ...readEditor(data),
      catalogConfigured,
      editionEnabled: aniListEnabled(),
      ...(!catalogConfigured ? shortcutStatus() : {}),
    };
  });
const trailer = createServerFn({ method: "GET" })
  .validator(id)
  .handler(({ data }) => trackedTrailer(data));
export const readShowTrailer = (tmdbId: number) => trailer({ data: tmdbId });
export const saveFinishVote = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      tmdbId: id,
      choice: z.enum(["up", "down"]).nullable(),
      expected: z.int().nonnegative(),
      addedAt: z.string().min(1),
    }),
  )
  .handler(({ data }) => setFinishVote(data.tmdbId, data.choice, data.expected, data.addedAt));
export const findShows = createServerFn({ method: "GET" })
  .validator(z.string().trim().min(1).max(256))
  .handler(async ({ data }) => {
    const expected = interval("interactions");
    return searchGrants(await searchTMDB(data), "catalog", expected);
  });
export const reportSearchChoice = createServerFn({ method: "POST" })
  .validator(searchChoice)
  .handler(({ data }) => {
    recordSearchChoice(data);
  });
export const seasons = createServerFn({ method: "GET" })
  .validator(id)
  .handler(({ data }) => previewSeasons(data));
export const addToLibrary = createServerFn({ method: "POST" })
  .validator(z.object({ tmdbId: id, range }))
  .handler(({ data }) => addWithReceipt(data.tmdbId, data.range));
export const updateShow = createServerFn({ method: "POST" })
  .middleware([undoTab])
  // A new field name also prevents a rollback server stripping the revision
  // and executing a newly issued edit without the check.
  .validator(
    z.union([
      z.strictObject({
        tmdbId: id,
        edit: change,
        revision: z.hash("sha256"),
        batch: z.strictObject(batch).optional(),
      }),
      z.strictObject({ tmdbId: id, action: change }),
    ]),
  )
  .handler(async ({ data, context }) => {
    const { tmdbId } = data;
    const action = "edit" in data ? data.edit : data.action;
    // Undo has its own receipt. Never hold the writer lock across a provider call.
    if (action.kind === "restore")
      return { undo: undoWatchChange(action.token, tmdbId, context.undoTab) };
    if (action.kind === "refresh") {
      await refreshShow(tmdbId);
      return;
    }
    if (!("revision" in data)) throw new Error("Show not changed. Reload this tab and try again.");
    const progress =
      data.batch && (action.kind === "season" || action.kind === "upTo")
        ? { ...data.batch, watched: action.kind === "upTo" || action.watched }
        : undefined;
    return editShow(
      tmdbId,
      data.revision,
      () => {
        switch (action.kind) {
          case "episode": {
            return changeEpisode(action.episodeId, action.watched, tmdbId);
          }
          case "season": {
            return { undoToken: setSeasonWatched(tmdbId, action.seasonNumber, action.watched) };
          }
          case "upTo": {
            return { undoToken: markUpTo(tmdbId, action.seasonNumber, action.episodeNumber) };
          }
          case "status": {
            setManualStatus(tmdbId, action.status);
            return;
          }
          case "remove": {
            removeShow(tmdbId);
            return;
          }
        }
      },
      progress,
    );
  });
