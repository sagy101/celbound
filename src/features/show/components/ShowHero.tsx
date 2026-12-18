import { tmdbImageUrl } from "../../../integrations/tmdb/image";
import { ShowTrailer, type ReadTrailer } from "./ShowTrailer";
import type { ReactNode } from "react";
import { useEpisodePress } from "./use-episode-press";
import { ReadingInsert } from "../../../ui/primitives/reading-insert";
import { ArtPrint } from "./ArtPrint";
import { FinishVoteStrip, type Ballot } from "./FinishVote";
import { CatalogImage } from "../../../ui/catalog-image";
import type { LibraryShow, LibraryEpisode } from "../types";
import { Icon } from "../../../ui/primitives/icon";
import { episodeCode, Poster, showFacts, statusLabels } from "./show-print";
export function ShowHero({
  show,
  next,
  today,
  pending,
  saving,
  onWatch,
  finish,
  streaming,
  playback,
  readTrailer,
}: {
  show: LibraryShow;
  next: LibraryEpisode | undefined;
  today: string;
  pending: boolean;
  saving: boolean;
  onWatch: () => void;
  finish?: Ballot | undefined;
  streaming?: ReactNode;
  playback?: ReactNode;
  readTrailer?: ReadTrailer | undefined;
}) {
  const bind = useEpisodePress(pending, next && [next], show);
  const hasMedia = Boolean(streaming) || Boolean(readTrailer);
  const hasAbout = Boolean(show.overview || show.networks.length);
  const facts = showFacts(show, today);
  const caption = next
    ? `Next episode · ${episodeCode(next.seasonNumber, next.episodeNumber)}`
    : "";
  const metadata = [show.firstAirDate?.slice(0, 4), ...show.genres].filter(Boolean).join(" · ");
  const ticket = next && (
    <span className="show-next-window">
      <span className="show-next-copy">
        <small>{caption}</small> <strong>{next.name}</strong>
      </span>
    </span>
  );
  const watch = next && (
    <button
      className="show-next"
      aria-label={`${caption} ${next.name} ${saving ? "Saving…" : "Mark watched"}`}
      data-saving={saving || undefined}
      {...bind(next, onWatch)}
      disabled={pending}
    >
      {!playback && ticket}
      <span className="show-next-tick">
        <Icon name="check" />
      </span>
      <span className="show-next-saving">Saving…</span>
    </button>
  );
  return (
    <header className="show-hero">
      {show.backdropPath && (
        <div className="show-backdrop" aria-hidden="true">
          <CatalogImage loading="eager" src={tmdbImageUrl("w1280", show.backdropPath)} />
        </div>
      )}
      <div className="show-cover">
        <Poster show={show}>
          {show.posterPath && (
            <ArtPrint
              key={show.posterPath}
              title={show.name}
              src={tmdbImageUrl("w780", show.posterPath)}
            />
          )}
        </Poster>
        <div className="show-title">
          <span className="show-kicker" data-quiet={show.status === "watching" || undefined}>
            {statusLabels[show.status]}
          </span>
          <h2 tabIndex={-1}>{show.name}</h2>
          {metadata && <p className="show-metadata">{metadata}</p>}
        </div>
        {(hasAbout || hasMedia) && (
          <div className="show-info">
            {hasAbout && (
              <ReadingInsert
                className="show-overview"
                icon="book"
                label={hasMedia ? "About" : "About this series"}
                accessibleLabel="About this series"
              >
                {show.overview && <p>{show.overview}</p>}
                {show.networks.length > 0 && (
                  <p className="show-metadata">{show.networks.join(" · ")}</p>
                )}
              </ReadingInsert>
            )}
            {streaming}
            {readTrailer && (
              <ShowTrailer
                key={show.tmdbId}
                id={show.tmdbId}
                title={show.name}
                read={readTrailer}
              />
            )}
          </div>
        )}
        <div className="show-readout">
          <span>
            {facts.watched} of {facts.total} aired episodes watched
          </span>
          <span className="watch-ink-bed">
            <progress
              style={{ transform: `scaleX(${String(facts.progress)})` }}
              aria-label="Show progress"
              value={facts.watched}
              max={Math.max(1, facts.total)}
            />
          </span>
        </div>
      </div>
      {show.status === "completed" && finish && <FinishVoteStrip {...finish} blocked={pending} />}
      {!next && facts.total > 0 && !(show.status === "completed" && finish) && (
        <div className="show-current" tabIndex={-1}>
          <Icon name="check" />
          All aired episodes watched
        </div>
      )}
      {playback ? (
        <div className="show-next-panel">
          {ticket}
          {playback}
          {watch}
        </div>
      ) : (
        watch
      )}
    </header>
  );
}
