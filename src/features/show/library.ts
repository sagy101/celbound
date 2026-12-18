import { and, desc, eq, getTableColumns } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { playbackJoin, playbackOrigin } from "./playback-origin";
import { episodes, kv, shows, watchStates } from "../../db/schema";
import { deriveShowStatus } from "../../domain/status";
import type { LibraryEpisode, LibraryShow } from "./types";

function readEpisodesByShow(db: Pick<ReturnType<typeof getDatabase>, "select">, tmdbId?: number) {
  const { active, ...metadata } = getTableColumns(episodes);
  const rows = db
    .select({
      ...metadata,
      watched: watchStates.watched,
      source: watchStates.source,
      playback: kv.value,
      changedAt: watchStates.changedAt,
    })
    .from(episodes)
    .leftJoin(watchStates, eq(episodes.tmdbId, watchStates.episodeId))
    .leftJoin(kv, playbackJoin)
    .where(and(eq(active, true), tmdbId === undefined ? undefined : eq(episodes.showId, tmdbId)))
    .orderBy(episodes.showId, episodes.seasonNumber, episodes.episodeNumber)
    .all();
  const byShow = new Map<number, LibraryEpisode[]>();
  for (const { playback, ...row } of rows) {
    const bucket = byShow.get(row.showId) ?? [];
    const source =
      row.source === "manual" && playback !== null ? playbackOrigin.parse(playback) : row.source;
    bucket.push({ ...row, source, watched: row.watched ?? false });
    byShow.set(row.showId, bucket);
  }
  return byShow;
}

function readLibrary(tmdbId?: number): LibraryShow[] {
  const db = getDatabase();
  // Both queries see the same version, including while another process updates the volume.
  return db.transaction((tx) => {
    const series = tx
      .select()
      .from(shows)
      .where(tmdbId === undefined ? undefined : eq(shows.tmdbId, tmdbId))
      .orderBy(desc(shows.lastActivityAt), shows.tmdbId)
      .all();
    if (!series.length) return [];
    const byShow = readEpisodesByShow(tx, tmdbId);
    const today = new Date().toISOString().slice(0, 10);
    return series.map((show) => {
      const entries = byShow.get(show.tmdbId) ?? [];
      const ended = show.tmdbStatus === "Ended" || show.tmdbStatus === "Canceled";
      return {
        ...show,
        episodes: entries,
        status: deriveShowStatus(
          { manualStatus: show.manualStatus, ended, episodes: entries },
          today,
        ),
      };
    });
  });
}
export function listLibrary() {
  return readLibrary();
}
export function getShow(tmdbId: number) {
  return readLibrary(tmdbId)[0] ?? null;
}
export function requireShow(tmdbId: number) {
  const show = getShow(tmdbId);
  if (!show) throw new Error("Show is not in the library.");
  return show;
}
