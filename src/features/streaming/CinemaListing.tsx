import type { PlaybackTarget } from "../../lib/cinema";
import { Icon } from "../../ui/primitives/icon";
import { useCinema } from "../cinema/context";
import { PlaybackStrip } from "../cinema/controls/PlaybackStrip";
import { PlaybackChoices } from "../settings/PlaybackChoices";
import { episodeCode } from "../show/components/show-print";
import { restoreViewingFocus } from "./ViewingAction";
import type { ViewingTarget } from "./viewing-target";
import "./cinema-listing.css";

export function CinemaListing({ showId, target }: { showId: number; target: ViewingTarget }) {
  const cinema = useCinema();
  const row = target.episode;
  if (cinema?.status !== "connected" || !row || target.ambiguous || target.inactive) return null;
  const episode: PlaybackTarget = {
    showId,
    addedAt: target.addedAt,
    episodeId: row.id,
    season: row.season,
    episode: row.episode,
    intent: "episode",
  };
  const state = cinema.episode(episode);
  if (!state) return null;
  const code = episodeCode(row.season, row.episode);
  if (!state.ready) {
    return (
      <button
        type="button"
        className="paper-button cinema-lookup"
        ref={restoreViewingFocus}
        aria-haspopup="dialog"
        onClick={(event) => {
          cinema.open(episode, event.currentTarget);
        }}
      >
        <Icon name="search" />
        Find a stream for {code}
      </button>
    );
  }
  return (
    <section
      className="cinema-listing"
      ref={restoreViewingFocus}
      aria-label={"Celbound player for " + code}
    >
      <h3>
        <Icon name="upNext" /> Celbound player
      </h3>
      <PlaybackChoices
        compact
        scope={"preference for " + code}
        value={state.tracks ?? cinema.preferences}
        onChange={(next) => {
          cinema.override(episode, next);
        }}
      />
      <PlaybackStrip
        code={code}
        progress={state.progress}
        replay={!!target.watched}
        onOpen={(trigger) => {
          cinema.open(episode, trigger);
        }}
      />
    </section>
  );
}
