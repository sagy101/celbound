import { recordTracking } from "./record-tracking";
import { recordReaction } from "../discover/measurement/record-reaction";
import { and, eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes, shows, watchStates } from "../../db/schema";
import type { Completion } from "../../lib/cinema";
import { rememberPlayback } from "./playback-origin";
import { advanceUndoRevision } from "./undo-revision";
import type { ManualStatus } from "../../domain/status";
import { inWatchRange, type WatchRange } from "../../domain/watch-range";
import { nextWatchRevision, rememberWatchChange } from "./watch-undo";
import { rememberBulkAdvance, rememberSingle, rememberDrop } from "./watch-provenance";
import { requireShow } from "./library";
import type { LibraryEpisode } from "./types";

function selectRange(entries: LibraryEpisode[], range: WatchRange, today: string) {
  if (
    range.kind === "episode" &&
    (range.seasonNumber < 1 ||
      !entries.some(
        (e) => e.seasonNumber === range.seasonNumber && e.episodeNumber === range.episodeNumber,
      ))
  )
    throw new Error("Choose a regular episode listed for this show.");
  return entries.filter((e) => inWatchRange(e, range, today));
}
// The caller holds a write transaction covering the whole gesture, including its activity update.
function writeMarks(
  showId: number,
  episodeIds: number[],
  watched: boolean,
  gesture: "single" | Completion | "season" | "through" | "initialize" = "initialize",
  at = Date.now(),
  expected?: string | null,
) {
  const automatic = gesture === "measured" || gesture === "estimated";
  const undoable = gesture !== "initialize";
  const db = getDatabase();
  const changed: Parameters<typeof rememberWatchChange>[0]["rows"] = [];
  for (const episodeId of episodeIds) {
    const previous = db
      .select()
      .from(watchStates)
      .where(eq(watchStates.episodeId, episodeId))
      .get();
    if (undoable && !previous && !watched) continue;
    if (previous?.watched !== watched) changed.push({ episodeId, previous: previous ?? null });
  }
  if (!changed.length) return null;
  const changedAt = nextWatchRevision(at);
  if (watched) {
    if (gesture === "single") rememberSingle(changedAt, at);
    else {
      if (automatic) rememberPlayback(changedAt, gesture);
      rememberBulkAdvance(changedAt, at);
    }
  }
  const show = db
    .select({ activity: shows.lastActivityAt })
    .from(shows)
    .where(eq(shows.tmdbId, showId))
    .get();
  if (!show) throw new Error("Show is not in the library.");
  const state = { watched, source: "manual", changedAt } satisfies Pick<
    typeof watchStates.$inferInsert,
    "watched" | "source" | "changedAt"
  >;
  for (const { episodeId } of changed) {
    db.insert(watchStates)
      .values({ episodeId, ...state })
      .onConflictDoUpdate({ target: watchStates.episodeId, set: state })
      .run();
  }
  db.update(shows).set({ lastActivityAt: changedAt }).where(eq(shows.tmdbId, showId)).run();
  if (!automatic) recordTracking(showId, at, { gesture, rows: changed, state }, expected);
  return undoable
    ? rememberWatchChange({ showId, activity: show.activity, watched, changedAt, rows: changed })
    : null;
}

export interface EpisodeReceipt {
  undoToken: string | null;
  milestone: "completed" | "caught-up" | null;
}

export function setEpisodeWatched(episodeId: number, watched: boolean, expectedShowId?: number) {
  return changeEpisode(episodeId, watched, expectedShowId).undoToken;
}

export function changeEpisode(
  episodeId: number,
  watched: boolean,
  expectedShowId?: number,
  completion?: Completion,
): EpisodeReceipt {
  const db = getDatabase();
  return db.transaction(
    (tx) => {
      const row = tx
        .select({
          showId: episodes.showId,
          season: episodes.seasonNumber,
          airDate: episodes.airDate,
        })
        .from(episodes)
        .where(and(eq(episodes.tmdbId, episodeId), eq(episodes.active, true)))
        .get();
      if (!row || (expectedShowId !== undefined && row.showId !== expectedShowId))
        throw new Error("Episode is not in the library.");
      const at = Date.now();
      const undoToken = writeMarks(row.showId, [episodeId], watched, completion ?? "single", at);
      // Only a newly watched, aired episode can close the last gap. Read its
      // show's resulting status while this transaction still owns the write.
      if (
        !undoToken ||
        !watched ||
        row.season < 1 ||
        !row.airDate ||
        row.airDate > new Date().toISOString().slice(0, 10)
      )
        return { undoToken, milestone: null };
      const { status, lastActivityAt, episodes: entries } = requireShow(row.showId);
      if (!completion && status === "completed") {
        const today = new Date().toISOString().slice(0, 10);
        recordReaction(row.showId, {
          kind: "completed",
          at,
          revision: Date.parse(lastActivityAt),
          count: entries.filter(
            (e) => e.seasonNumber > 0 && e.airDate && e.airDate <= today && e.watched,
          ).length,
        });
      }
      return {
        undoToken,
        milestone: status === "completed" || status === "caught-up" ? status : null,
      };
    },
    { behavior: "immediate" },
  );
}

export function setSeasonWatched(tmdbId: number, seasonNumber: number, watched: boolean) {
  return getDatabase().transaction(
    () => {
      const entries = requireShow(tmdbId).episodes.filter((e) => e.seasonNumber === seasonNumber);
      if (!entries.length) throw new Error("Season has no episodes in the library.");
      return writeMarks(
        tmdbId,
        entries.map((e) => e.tmdbId),
        watched,
        "season",
      );
    },
    { behavior: "immediate" },
  );
}
export function restoreWatchStates(
  tmdbId: number,
  states: readonly { episodeId: number; watched: boolean }[],
) {
  getDatabase().transaction(
    () => {
      const available = new Set(requireShow(tmdbId).episodes.map((episode) => episode.tmdbId));
      const watched: number[] = [];
      const unwatched: number[] = [];
      for (const state of states) {
        if (!available.delete(state.episodeId))
          throw new Error("Choose distinct active episodes from this show.");
        (state.watched ? watched : unwatched).push(state.episodeId);
      }
      writeMarks(tmdbId, watched, true);
      writeMarks(tmdbId, unwatched, false);
    },
    { behavior: "immediate" },
  );
}

export function markRange(
  tmdbId: number,
  range: WatchRange,
  undoable = false,
  expected?: string | null,
) {
  const today = new Date().toISOString().slice(0, 10);
  const entries = selectRange(requireShow(tmdbId).episodes, range, today);
  return writeMarks(
    tmdbId,
    entries.map((e) => e.tmdbId),
    true,
    undoable ? "through" : "initialize",
    Date.now(),
    expected,
  );
}
export function markUpTo(tmdbId: number, seasonNumber: number, episodeNumber: number) {
  return getDatabase().transaction(
    () => {
      return markRange(tmdbId, { kind: "episode", seasonNumber, episodeNumber }, true);
    },
    { behavior: "immediate" },
  );
}
export function setManualStatus(tmdbId: number, status: ManualStatus) {
  getDatabase().transaction(
    (tx) => {
      const at = Date.now();
      const prior = tx
        .select({ status: shows.manualStatus })
        .from(shows)
        .where(eq(shows.tmdbId, tmdbId))
        .get();
      const revision = nextWatchRevision(at);
      const result = tx
        .update(shows)
        .set({ manualStatus: status, lastActivityAt: revision })
        .where(eq(shows.tmdbId, tmdbId))
        .run();
      if (!result.changes) throw new Error("Show is not in the library.");
      if (prior && prior.status !== status) {
        advanceUndoRevision(tmdbId);
        recordTracking(tmdbId, at, { gesture: "status", priorStatus: prior.status });
      }
      rememberDrop(tmdbId, status === "dropped" ? revision : null);
      if (status === "dropped")
        recordReaction(tmdbId, {
          kind: "drop",
          at,
          revision: Date.parse(revision),
          early: () => {
            const regular = requireShow(tmdbId).episodes.filter((e) => e.seasonNumber > 0);
            return regular.filter((e) => e.watched).length < regular.length / 2;
          },
        });
    },
    { behavior: "immediate" },
  );
}
