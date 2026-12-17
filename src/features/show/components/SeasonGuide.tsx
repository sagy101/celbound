import { EpisodeRange } from "./EpisodeRange";
import { useEpisodePress } from "./use-episode-press";
import { useCallback, useId, useRef, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { useEntryText } from "../../../ui/entry-memory";
import { Icon } from "../../../ui/primitives/icon";
import type { LibraryEpisode } from "../types";
import type { useShowPlayback } from "./show-playback";
import type { ShowAction } from "./show-actions";
import { episodeCode } from "./show-print";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const sources = {
  manual: "Manual",
  crunchyroll: "Crunchyroll",
  import: "Import",
  measured: "Measured",
  estimated: "Estimated",
};
type Episode = LibraryEpisode;
type Run = (action: ShowAction) => void;
function EpisodeRow({
  children,
  playback,
  episode: e,
  bind,
  bookmark,
  today,
  run,
  pending,
  saving,
}: {
  children?: ReactNode;
  playback?: ReactNode;
  episode: Episode;
  bind: ReturnType<typeof useEpisodePress>;
  bookmark: Ref<HTMLHeadingElement>;
  today: string;
  run: Run;
  pending: boolean;
  saving: boolean;
}) {
  const code = episodeCode(e.seasonNumber, e.episodeNumber);
  const future = !e.airDate || e.airDate > today;
  const markUpTo = () => {
    run({ kind: "upTo", seasonNumber: e.seasonNumber, episodeNumber: e.episodeNumber });
  };
  return (
    <li className="show-episode" data-future={future}>
      <span className="episode-label">{`Episode ${String(e.episodeNumber)}`}</span>
      <span className="show-number" aria-hidden="true">
        {String(e.episodeNumber).padStart(2, "0")}
      </span>
      <div className="show-ep-info">
        <h4 ref={bookmark} tabIndex={bookmark || playback !== undefined ? -1 : undefined}>
          {e.name}
        </h4>
        <div className="show-ep-meta">
          {e.airDate ? (
            <time dateTime={e.airDate}>
              {dateFormat.format(new Date(e.airDate + "T12:00:00Z"))}
            </time>
          ) : (
            <span>Air date TBA</span>
          )}
          {e.runtime !== null && <span>{e.runtime} min</span>}
          {e.source && <span className="show-source">{sources[e.source]}</span>}
        </div>
      </div>
      {playback}
      <button
        type="button"
        className="show-episode-tick"
        data-watch-episode={e.tmdbId}
        data-saving={saving || undefined}
        aria-pressed={e.watched}
        aria-label={`Mark ${code} ${e.watched ? "unwatched" : "watched"}`}
        disabled={pending}
        {...bind(e, (shift) => {
          if (shift && e.seasonNumber > 0) markUpTo();
          else run({ kind: "episode", episodeId: e.tmdbId, watched: !e.watched });
        })}
      >
        <Icon name="check" />
      </button>
      {children}
    </li>
  );
}
// Skip ordinary one or two cour runs. Keep a short tail with the preceding section.
function hasReturn(position: number, count: number) {
  return count > 24 && (position === count || (position % 20 === 0 && count - position >= 10));
}

function focusTitle(title: HTMLHeadingElement | null, block: "start" | "center") {
  title?.focus({ preventScroll: true });
  title?.scrollIntoView({ block });
}

export type SeasonStreaming = (season: number, pin: () => void) => ReactNode;

export function SeasonGuide({
  seriesName,
  playback,
  seasonStreaming,
  episodes,
  current,
  next,
  today,
  pending,
  saving,
  run,
}: {
  seriesName: string;
  playback?: ReturnType<typeof useShowPlayback>;
  seasonStreaming?: SeasonStreaming | undefined;
  episodes: Episode[];
  current: number | undefined;
  next: Episode | undefined;
  today: string;
  pending: boolean;
  saving?: number | undefined;
  run: Run;
}) {
  const [selection, select] = useEntryText("show-season", "auto");
  const panel = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const bookmark = useRef<HTMLHeadingElement>(null);
  // A withdrawn season must dismiss its own directory, never transfer its
  // open dialog or a held press to the replacement season.
  const seasonHeading = useCallback((row: HTMLDivElement | null) => {
    if (!row) return;
    return () => {
      if (!row.querySelector("dialog[open]")?.contains(document.activeElement)) return;
      const guide = heading.current;
      queueMicrotask(() => {
        if (guide?.isConnected && document.activeElement === document.body) guide.focus();
      });
    };
  }, []);
  function jump() {
    // Reinstate the automatic season before focusing the title, never its watch button.
    flushSync(() => {
      select("auto");
    });
    focusTitle(bookmark.current, "center");
  }
  const groups = new Map<number, Episode[]>();
  for (const e of episodes) {
    const group = groups.get(e.seasonNumber);
    if (group) group.push(e);
    else groups.set(e.seasonNumber, [e]);
  }
  const regularFirst = [...groups.keys()].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
  const selected =
    selection === "closed"
      ? undefined
      : (regularFirst.find((n) => String(n) === selection) ?? current);
  const visible = selected === undefined ? undefined : groups.get(selected);
  const seasonPlayback = selected === undefined ? undefined : playback?.(selected);
  const bind = useEpisodePress(pending, visible);
  const seen = visible?.filter((e) => e.watched).length;
  const label = (s: number) => (s === 0 ? "Specials" : `Season ${String(s)}`);
  const returnToSeasons = selected !== undefined && (
    <button
      type="button"
      className="guide-return"
      aria-label={`Back to seasons · ${seriesName} · ${label(selected)}`}
      onClick={() => {
        focusTitle(heading.current, "start");
      }}
    >
      <span>{seriesName}</span>
      <b>{label(selected)}</b>
      <strong>
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M2 3h16M4 13l6-6 6 6M10 7v11" />
        </svg>
        Seasons
      </strong>
    </button>
  );
  // A watch can move Next across a season boundary. Keep the submitting control until Jump.
  function mark(action: ShowAction) {
    if (selected !== undefined) select(String(selected));
    run(action);
  }
  return (
    <section
      className="show-guide"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      }}
    >
      <div className="guide-heading">
        <h2 ref={heading} tabIndex={-1}>
          Episode guide
        </h2>
        {next && (
          <button
            type="button"
            className="guide-bookmark"
            onClick={jump}
            disabled={pending}
            aria-controls={panel}
          >
            Jump to {episodeCode(next.seasonNumber, next.episodeNumber)}
          </button>
        )}
      </div>
      {groups.size === 0 ? (
        <p>No episodes listed yet.</p>
      ) : (
        <div className="show-season-rail" role="group" aria-label="Seasons">
          {regularFirst.map((n) => (
            <button
              type="button"
              key={n}
              style={{ flexGrow: groups.get(n)?.length }}
              aria-controls={panel}
              aria-expanded={n === selected}
              onClick={() => {
                select(n === selected ? "closed" : String(n));
              }}
            >
              {label(n)}
              <small>{groups.get(n)?.length} ep</small>
            </button>
          ))}
        </div>
      )}
      <div id={panel}>
        {visible && selected !== undefined && (
          <>
            <div key={selected} ref={seasonHeading} className="show-season-heading">
              <h3>{label(selected)}</h3>
              <span key={seen}>
                {seen} / {visible.length} watched
              </span>
              {selected > 0 &&
                seasonStreaming?.(selected, () => {
                  select(String(selected));
                })}
              <div className="show-season-marks" role="group" aria-label={label(selected)}>
                {[true, false].map((watched) => {
                  const state = watched ? "watched" : "unwatched";
                  return (
                    <button
                      key={state}
                      type="button"
                      aria-label={`Mark all ${state} · ${label(selected)}`}
                      title={`Mark every episode in ${label(selected)} ${state}, including unaired episodes.`}
                      disabled={pending}
                      {...bind(visible, () => {
                        mark({ kind: "season", seasonNumber: selected, watched });
                      })}
                    >
                      <span aria-hidden="true">{watched && <Icon name="check" />}</span>
                      Mark all {state}
                    </button>
                  );
                })}
                {selected > 0 && (
                  <EpisodeRange
                    season={selected}
                    episodes={episodes}
                    today={today}
                    pending={pending}
                    bind={bind}
                    run={mark}
                  />
                )}
              </div>
            </div>
            <ol className="show-episodes">
              {visible.map((e, index) => (
                <EpisodeRow
                  key={e.tmdbId}
                  bookmark={next === e ? bookmark : null}
                  playback={seasonPlayback?.(e, () => {
                    select(String(selected));
                  })}
                  episode={e}
                  bind={bind}
                  today={today}
                  pending={pending}
                  saving={saving === e.tmdbId}
                  run={mark}
                >
                  {hasReturn(index + 1, visible.length) && returnToSeasons}
                </EpisodeRow>
              ))}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}
