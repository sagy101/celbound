import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes } from "../../db/schema";
import { getShow } from "../show/library";
import { changeEpisode } from "../show/tracking";
import { readUndoRevision } from "../show/undo-revision";
import { makeFeed, type QueueEntry } from "./feed";

interface WatchRequest {
  episodeId: number;
  expected?: QueueEntry["expected"] | undefined;
}

export function watchFromHome(data: number | WatchRequest) {
  const { episodeId, expected }: WatchRequest =
    typeof data === "number" ? { episodeId: data } : data;
  function conflict() {
    // Earlier clients would read a conflict receipt as “already watched”.
    if (!expected) throw Error("Progress changed. Reload Up Next before marking this episode.");
    return { conflict: true } as const;
  }

  // Refreshing a tab cannot order writes already in flight. Check the actual
  // card and its mark in the same transaction as the change and Undo receipt.
  return getDatabase().transaction(
    (tx) => {
      const showId =
        expected?.showId ??
        tx
          .select({ id: episodes.showId })
          .from(episodes)
          .where(eq(episodes.tmdbId, episodeId))
          .get()?.id;
      if (showId === undefined) return conflict();
      const show = getShow(showId);
      const episode = show?.episodes.find((item) => item.tmdbId === episodeId);
      if (!show || !episode) return conflict();
      if (
        expected &&
        (show.addedAt !== expected.addedAt ||
          episode.seasonNumber !== expected.season ||
          episode.episodeNumber !== expected.episode)
      )
        return conflict();

      if (!episode.watched) {
        const today = new Date().toISOString().slice(0, 10);
        const [next] = makeFeed([show], today, null).queue;
        // An older client can only claim an untouched gap. It cannot tell us
        // whether it saw a manual correction made on another device.
        if (
          next?.current.id !== String(episodeId) ||
          episode.changedAt !== (expected?.changedAt ?? null) ||
          readUndoRevision(showId) !== (expected?.undoRevision ?? null)
        )
          return conflict();
      }
      const receipt = changeEpisode(episodeId, true, showId);
      return typeof data === "number" ? receipt.undoToken : receipt;
    },
    { behavior: "immediate" },
  );
}
