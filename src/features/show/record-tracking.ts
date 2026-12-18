import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes, shows, watchStates } from "../../db/schema";
import { isAiredRegular } from "../../domain/episode-order";
import type { ManualStatus } from "../../domain/status";
import { hasPlayback } from "./playback-origin";
import { record, researchGap } from "../research/store.server";
import type { LibraryEpisode } from "./types";
import type { TrackingEvent } from "../research/tracking-event";

type Mark = Omit<typeof watchStates.$inferSelect, "episodeId">;
type Edit =
  | { gesture: "catalog"; prior: LibraryEpisode[]; ended: boolean }
  | { gesture: "status"; priorStatus: ManualStatus }
  | {
      gesture: Exclude<TrackingEvent["gesture"], "status" | "catalog">;
      rows: { episodeId: number; previous: Mark | null }[];
      state: Mark;
    };

function mark(state: Mark | null) {
  return state && { watched: state.watched, source: state.source, revision: state.changedAt };
}

function readEpisodes(tmdbId: number) {
  return getDatabase()
    .select({
      episodeId: episodes.tmdbId,
      seasonNumber: episodes.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      airDate: episodes.airDate,
      active: episodes.active,
      runtime: episodes.runtime,
      watched: watchStates.watched,
    })
    .from(episodes)
    .leftJoin(watchStates, eq(episodes.tmdbId, watchStates.episodeId))
    .where(eq(episodes.showId, tmdbId))
    .orderBy(episodes.tmdbId)
    .all();
}

type Episode = ReturnType<typeof readEpisodes>[number];

function progress(rows: Pick<Episode, "seasonNumber" | "airDate" | "watched">[], today: string) {
  const aired = rows.filter((e) => isAiredRegular(e, today));
  return {
    regular: rows.length,
    watched: rows.filter((e) => e.watched).length,
    aired: aired.length,
    backlog: aired.filter((e) => !e.watched).length,
    latestAirDate: aired.reduce<string | null>(
      (latest, e) => (e.airDate && (!latest || e.airDate > latest) ? e.airDate : latest),
      null,
    ),
  };
}

function seasons(regular: Episode[], today: string) {
  const groups = new Map<number, Episode[]>();
  for (const e of regular) {
    const group = groups.get(e.seasonNumber);
    if (group) group.push(e);
    else groups.set(e.seasonNumber, [e]);
  }
  return Array.from(groups, ([seasonNumber, rows]) => {
    const { regular, watched, aired, latestAirDate } = progress(rows, today);
    const keys = rows.map((e) => [e.episodeId, e.episodeNumber, e.airDate, e.runtime]);
    return {
      seasonNumber,
      regular,
      watched,
      aired,
      latestAirDate,
      knownDates: rows.filter((e) => e.airDate !== null).length,
      knownRuntime: rows.filter((e) => e.runtime !== null && e.runtime > 0).length,
      episodeSetHash: createHash("sha256").update(JSON.stringify(keys)).digest("hex"),
    };
  });
}

function changes(rows: Episode[], edit: Edit) {
  if (edit.gesture === "status" || edit.gesture === "catalog") return [];
  const byId = new Map(rows.map((e) => [e.episodeId, e]));
  return edit.rows.map(({ episodeId, previous }) => {
    const episode = byId.get(episodeId);
    if (!episode) throw Error("Missing episode in tracking change");
    const { seasonNumber, episodeNumber, airDate, runtime, active } = episode;
    return {
      episodeId,
      seasonNumber,
      episodeNumber,
      airDate,
      active,
      runtime: runtime && runtime > 0 ? runtime : null,
      before: mark(edit.gesture === "undo" ? edit.state : previous),
      after: mark(edit.gesture === "undo" ? previous : edit.state),
    };
  });
}

function includeInLibraryResearch(edit: Edit) {
  if (edit.gesture === "catalog" || edit.gesture === "status") return true;
  if (edit.gesture === "undo" && hasPlayback([edit.state.changedAt])) return false;
  // Legacy tracking has no automatic origin. A manual correction or
  // restoration touching playback cannot be represented truthfully.
  const revisions = edit.rows.flatMap(({ previous }) =>
    previous?.source === "manual" && previous.watched ? [previous.changedAt] : [],
  );
  if (!hasPlayback(revisions)) return true;
  researchGap();
  return false;
}

// The writer still owns the transaction. Reverse just its successful changes
// to recover the active regular count immediately before this gesture.
export function recordTracking(
  tmdbId: number,
  actionAt: number,
  edit: Edit,
  expected?: string | null,
) {
  record(
    "library",
    (): TrackingEvent | null => {
      if (!includeInLibraryResearch(edit)) return null;
      const show = getDatabase()
        .select({
          addedAt: shows.addedAt,
          currentStatus: shows.manualStatus,
          status: shows.tmdbStatus,
        })
        .from(shows)
        .where(eq(shows.tmdbId, tmdbId))
        .get();
      if (!show) throw Error("Missing series in tracking change");
      const rows = readEpisodes(tmdbId);
      const regular = rows.filter((e) => e.active && e.seasonNumber > 0);
      const today = new Date(actionAt).toISOString().slice(0, 10);
      const summary = progress(regular, today);
      const delta = changes(rows, edit);
      const before =
        edit.gesture === "catalog"
          ? { ...progress(edit.prior, today), ended: edit.ended }
          : undefined;
      let priorWatches = before?.watched ?? summary.watched;
      for (const e of delta) {
        if (!e.active || e.seasonNumber === 0) continue;
        if (e.before?.watched) priorWatches++;
        if (e.after?.watched) priorWatches--;
      }
      return {
        kind: "tracking",
        tmdbId,
        addedAt: show.addedAt,
        actionAt,
        gesture: edit.gesture,
        changes: delta,
        priorStatus: edit.gesture === "status" ? edit.priorStatus : show.currentStatus,
        currentStatus: show.currentStatus,
        priorWatches,
        ...summary,
        ...(before && {
          catalogBefore: {
            regular: before.regular,
            aired: before.aired,
            backlog: before.backlog,
            ended: before.ended,
          },
        }),
        ended: show.status === "Ended" || show.status === "Canceled",
        seasons: seasons(regular, today),
      };
    },
    expected,
  );
}
