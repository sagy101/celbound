import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { watchStates } from "../../db/schema";
import type { SearchDiagnostics } from "../../domain/playback/diagnostics";
import { discoverEpisode } from "../../integrations/torrentio/client";
import type {
  LaunchTarget,
  PlaybackCheckpoint,
  PlaybackPreferences,
  PlaybackTarget,
} from "../../lib/cinema";
import { recordCinema } from "../research/cinema.server";
import { cinemaSearchInterval, interval, record } from "../research/store.server";
import { getShow } from "../show/library";
import { playbackTarget, completePlayback } from "../show/playback-tracking";
import { beginPlayback, checkpoint } from "./checkpoint.server";
import { bindChoice, confirmChoice, signedChoice } from "./launch.server";
import type { Choice } from "./requests";

export async function search(owner: string, request: PlaybackTarget, signal: AbortSignal) {
  const target = playbackTarget(request);
  if (!target) return { status: "stale" } as const;
  const show = getShow(request.showId);
  const episode = show?.episodes.find((e) => e.tmdbId === request.episodeId);
  if (!show || !episode) return { status: "stale" } as const;
  let diagnostics: SearchDiagnostics = { total: 0, accepted: 0, candidates: [] };
  const period = cinemaSearchInterval();
  const lookup = period
    ? await discoverEpisode(target, signal, (observed) => {
        diagnostics = observed;
      })
    : await discoverEpisode(target, signal);
  if (period)
    record(
      "cinema",
      () => ({
        kind: "cinema-search",
        tmdbId: target.showId,
        episodeId: target.episodeId,
        season: target.season,
        episode: target.episode,
        intent: target.intent,
        outcome: lookup.status,
        total: diagnostics.total,
        accepted: diagnostics.accepted,
        candidates: diagnostics.candidates.map(({ rank, reason, container, resolution }) => ({
          rank,
          reason,
          container,
          resolution,
        })),
      }),
      period,
    );
  if (lookup.status !== "matches") return { status: lookup.status };
  return {
    status: "matches",
    title: show.name + " · " + episode.name,
    files: lookup.candidates.map((candidate) => ({
      candidate,
      choice: bindChoice(owner, target, candidate),
    })),
  } as const;
}

function replay(target: LaunchTarget) {
  if (!target.changedAt) return false;
  const row = getDatabase()
    .select()
    .from(watchStates)
    .where(eq(watchStates.episodeId, target.episodeId))
    .get();
  return !!row?.watched && row.changedAt === target.changedAt;
}
export function currentChoice(owner: string, choice: Choice) {
  const { target } = choice;
  if (!signedChoice(owner, choice)) return false;
  const actual = playbackTarget(target);
  return actual?.changedAt === target.changedAt && actual.undoRevision === target.undoRevision;
}
export function openMovie(owner: string, choice: Choice, bytes: number) {
  const verified = confirmChoice(owner, choice, bytes);
  if (!verified) return null;
  const { target, cut } = verified;
  const opened = beginPlayback(target, cut, owner, "ranges", playbackTarget, () =>
    interval("cinema"),
  );
  if (!opened) return null;
  return { ...opened, cut, progress: replay(target) ? null : opened.progress };
}

export function saveSample(
  owner: string,
  sample: PlaybackCheckpoint,
  tracks?: PlaybackPreferences,
) {
  return checkpoint(
    owner,
    sample,
    playbackTarget,
    completePlayback,
    (target, input, completion, period) => {
      if (!period) return;
      recordCinema(period, target, input, {
        mode: "ranges",
        completion,
        rewatch: replay(target),
        ...(tracks ? { tracks } : {}),
      });
    },
  );
}
