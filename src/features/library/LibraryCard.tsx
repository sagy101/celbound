import { memo } from "react";
import type { LibraryEntry } from "../show/library-views";
import { episodeCode, Poster, statusLabels, stockFor } from "../show/components/show-print";
import { SpineControl } from "./SpineControls";
import type { useSpineActions } from "./use-spine-actions";

export const LibraryCard = memo(function LibraryCard({
  show,
  facts,
  marked,
  spine: targets,
  mark,
  busy,
  editable,
}: LibraryEntry & {
  editable: boolean;
  marked: boolean;
  mark: ReturnType<typeof useSpineActions>["mark"];
  busy: boolean;
}) {
  const spine = editable ? targets : undefined;
  const tone = show.status === "completed" || show.status === "dropped";
  return (
    <li
      data-volume={show.tmdbId}
      data-stock={stockFor(show.tmdbId)}
      data-tone={tone}
      data-spine={spine?.watch || spine?.unwatch ? "" : undefined}
      data-forward={
        spine?.watch ? "Watch " + episodeCode(spine.watch.season, spine.watch.episode) : undefined
      }
      data-backward={
        spine?.unwatch
          ? "Unwatch " + episodeCode(spine.unwatch.season, spine.unwatch.episode)
          : undefined
      }
    >
      <Jacket show={show} facts={facts} marked={marked} />
      {spine?.watch && (
        <SpineControl
          target={spine.watch}
          name={show.displayName ?? show.name}
          watched
          pending={busy}
          mark={mark}
          showId={show.tmdbId}
        />
      )}
      {spine?.unwatch && (
        <SpineControl
          target={spine.unwatch}
          name={show.displayName ?? show.name}
          watched={false}
          pending={busy}
          mark={mark}
          showId={show.tmdbId}
        />
      )}
    </li>
  );
});

// Turning the shelf changes the episode controls. Keep the printed jacket
// until the title, artwork, progress or bookmark actually changes.
const Jacket = memo(function Jacket({
  show,
  facts,
  marked,
}: Pick<LibraryEntry, "show" | "facts"> & { marked: boolean }) {
  const percent = Math.round(facts.progress * 100);
  return (
    <a
      href={`/show/${String(show.tmdbId)}`}
      id={marked ? "shelf-bookmark" : undefined}
      aria-current={marked ? "location" : undefined}
    >
      <Poster show={show} />
      <div className="library-caption">
        <span className="library-state">{statusLabels[show.status]}</span>
        <h3>{show.displayName ?? show.name}</h3>
        <div
          className="library-progress"
          role="progressbar"
          aria-label={`${show.displayName ?? show.name} progress`}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={`${String(facts.watched)} of ${String(facts.total)} aired episodes watched`}
        >
          <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" className="library-ring-track" />
            <circle
              cx="12"
              cy="12"
              r="9"
              pathLength="100"
              strokeDasharray={`${String(percent)} 100`}
              transform="rotate(-90 12 12)"
            />
          </svg>
          <span>
            {facts.watched} / {facts.total} aired
          </span>
        </div>
      </div>
    </a>
  );
});
