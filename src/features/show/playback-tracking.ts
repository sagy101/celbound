import { getDatabase } from "../../db/client";
import { isAiredRegular } from "../../domain/episode-order";
import type { Completion, LaunchTarget, PlaybackTarget } from "../../lib/cinema";
import { disputedNumbers } from "../streaming/viewing-target";
import { isQueueTarget } from "../up-next/watch-from-home";
import { getShow } from "./library";
import { changeEpisode, type EpisodeReceipt } from "./tracking";
import { readUndoRevision } from "./undo-revision";

export function playbackTarget(target: PlaybackTarget): LaunchTarget | null {
  const { showId, episodeId } = target;
  const show = getShow(showId);
  if (show?.addedAt !== target.addedAt || show.manualStatus) return null;
  const episode = show.episodes.find((row) => row.tmdbId === episodeId);
  const today = new Date().toISOString().slice(0, 10);
  if (
    episode?.seasonNumber !== target.season ||
    episode.episodeNumber !== target.episode ||
    episode.episodeNumber < 1 ||
    !isAiredRegular(episode, today) ||
    disputedNumbers(show, target.season).has(target.episode) ||
    (target.intent === "queue" && !isQueueTarget(show, episodeId, today))
  )
    return null;

  return { ...target, changedAt: episode.changedAt, undoRevision: readUndoRevision(showId) };
}

// Nest in the checkpoint transaction. The launch must still name precisely the
// same decision, even if another tab has undone a mark back to the same gap.
export function completePlayback(target: LaunchTarget, completion: Completion): EpisodeReceipt {
  return getDatabase().transaction(
    () => {
      const current = playbackTarget(target);
      if (current?.changedAt !== target.changedAt || current.undoRevision !== target.undoRevision)
        throw Error("Progress changed. Reload the episode before playing again.");
      return changeEpisode(target.episodeId, true, target.showId, completion);
    },
    { behavior: "immediate" },
  );
}
