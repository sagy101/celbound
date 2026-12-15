import { useId, useState } from "react";
import { flushSync } from "react-dom";
import { inWatchRange } from "../../../domain/watch-range";
import { useDialogPress } from "../../../ui/use-dialog-press";
import type { LibraryEpisode } from "../types";
import { episodeCode } from "./show-print";
import type { ShowAction } from "./show-actions";
import type { useEpisodePress } from "./use-episode-press";
import { useShowDialog } from "./use-show-dialog";

interface RangeProps {
  season: number;
  episodes: LibraryEpisode[];
  today: string;
  bind: ReturnType<typeof useEpisodePress>;
  run: (action: ShowAction) => void;
}

const code = (episode: LibraryEpisode) => episodeCode(episode.seasonNumber, episode.episodeNumber);

export function EpisodeRange({ pending, ...props }: RangeProps & { pending: boolean }) {
  const [open, setOpen] = useState(false);
  if (open && pending) setOpen(false);
  return (
    <>
      <button
        type="button"
        className="show-range"
        disabled={pending}
        aria-haspopup="dialog"
        aria-label={`Mark through… · Season ${String(props.season)}`}
        title="Choose an episode and review all earlier episodes before marking them watched. Excludes specials."
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <svg aria-hidden="true" viewBox="0 0 26 20" width="26" height="20">
          <path
            d="M1 10l5 5L17 4M11 13l2 2L24 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
          />
        </svg>
        Mark through…
      </button>
      {/* A changed guide must withdraw the choice and any held confirmation together. */}
      {open && !pending && (
        <RangeDialog
          {...props}
          key={JSON.stringify(
            props.episodes
              .filter((e) => e.seasonNumber > 0 && e.seasonNumber <= props.season)
              .map((e) => [
                e.tmdbId,
                e.seasonNumber,
                e.episodeNumber,
                e.watched,
                e.changedAt,
                e.name,
                e.airDate,
              ]),
          )}
          close={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function RangeDialog({
  season,
  episodes,
  today,
  bind,
  run,
  close,
}: RangeProps & { close: () => void }) {
  const dialog = useShowDialog();
  const press = useDialogPress();
  const heading = useId();
  const scope = useId();
  const [choice, choose] = useState("");
  // Two listings can share an episode number. The command includes both.
  const endpoints = new Map<string, { episode: LibraryEpisode; count: number }>();
  for (const episode of episodes) {
    if (episode.seasonNumber !== season) continue;
    const id = code(episode);
    const shared = endpoints.get(id);
    if (shared) shared.count++;
    else endpoints.set(id, { episode, count: 1 });
  }
  const selected = endpoints.get(choice);
  const end = selected?.episode;
  const range = end
    ? episodes.filter((e) =>
        inWatchRange(
          e,
          { kind: "episode", seasonNumber: season, episodeNumber: end.episodeNumber },
          today,
        ),
      )
    : [];
  const changed = range.filter((e) => !e.watched);
  const unaired = changed.filter((e) => e.airDate && e.airDate > today).length;
  const undated = changed.filter((e) => !e.airDate).length;
  const earlier = range.some((e) => e.seasonNumber < season);
  return (
    <dialog
      ref={dialog}
      className="range-dialog"
      aria-labelledby={heading}
      onCancel={close}
      {...press}
    >
      <h3 id={heading}>Mark through · Season {season}</h3>
      <label>
        Last episode
        <select
          value={choice}
          onChange={(event) => {
            choose(event.currentTarget.value);
          }}
        >
          <option value="">Choose an episode</option>
          {Array.from(endpoints, ([id, { episode, count }]) => (
            <option value={id} key={id}>
              {id} · {count > 1 ? String(count) + " entries" : episode.name}
            </option>
          ))}
        </select>
      </label>
      <div id={scope} aria-live="polite">
        {end && range[0] && (
          <>
            <strong>
              {code(range[0])} through {choice} · {range.length}{" "}
              {range.length === 1 ? "episode" : "episodes"}
            </strong>
            <p>
              {changed.length} to mark watched · {range.length - changed.length} already watched
            </p>
            {selected.count > 1 && (
              <p>
                Includes all {selected.count} entries numbered {choice}.
              </p>
            )}
            {unaired > 0 && (
              <p>
                Includes {unaired} unaired {unaired === 1 ? "episode" : "episodes"}.
              </p>
            )}
            {undated > 0 && (
              <p>
                Includes {undated} {undated === 1 ? "episode" : "episodes"} without an air date.
              </p>
            )}
          </>
        )}
        <p>
          {end
            ? earlier && "Includes earlier seasons. "
            : "Marks the selected episode and all earlier episodes watched. "}
          Excludes specials.
        </p>
      </div>
      <div className="range-actions">
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          key={choice}
          disabled={!changed.length}
          aria-describedby={scope}
          {...(end &&
            bind(end, () => {
              // The native dialog returns focus before Show records the submitter for Undo.
              flushSync(close);
              run({ kind: "upTo", seasonNumber: season, episodeNumber: end.episodeNumber });
            }))}
        >
          Mark through{choice && " " + choice}
        </button>
      </div>
    </dialog>
  );
}
