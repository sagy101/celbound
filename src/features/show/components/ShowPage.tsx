import { useEntryText } from "../../../ui/entry-memory";
import { ShowEditionLine, type ReadEdition } from "./ShowEditionLine";
import type { ReadTrailer } from "./ShowTrailer";
import type { Ballot } from "./FinishVote";
import { useRef, type ReactNode } from "react";
import { inStoryOrder, isReadyEpisode } from "../../../domain/episode-order";
import type { LibraryShow } from "../types";
import { ShowHero } from "./ShowHero";
import { SeasonGuide, type SeasonStreaming } from "./SeasonGuide";
import { type ShowAction, type ShowChangeResult, useShowActions } from "./show-actions";
import { stockFor } from "./show-print";
import "./show.css";
import "./season-guide.css";
import { useWatchMotion } from "./watch-motion";

export type { ShowAction } from "./show-actions";
function ShowSettings({
  show,
  run,
  pending,
}: {
  show: LibraryShow;
  run: (action: ShowAction) => void;
  pending: boolean;
}) {
  const confirmRemoval = useRef<typeof run | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <section className="show-settings">
      <h2>Manage show</h2>
      <div className="show-setting-buttons" role="group" aria-label="Tracking status">
        {(
          [
            { value: null, label: "Automatic" },
            { value: "paused", label: "Paused" },
            { value: "dropped", label: "Dropped" },
          ] satisfies { value: LibraryShow["manualStatus"]; label: string }[]
        ).map((option) => (
          <button
            key={option.label}
            aria-pressed={show.manualStatus === option.value}
            disabled={pending}
            onClick={() => {
              run({ kind: "status", status: option.value });
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="show-maintenance">
        <button
          disabled={pending}
          onClick={() => {
            run({ kind: "refresh" });
          }}
        >
          Refresh metadata
        </button>
        <button
          disabled={pending}
          className="show-remove"
          onClick={() => {
            // Background refresh can replace the guide while the dialog is open.
            confirmRemoval.current = run;
            dialog.current?.showModal();
          }}
        >
          Remove show
        </button>
      </div>
      <dialog ref={dialog} aria-labelledby="confirm-remove-show">
        <h3 id="confirm-remove-show">Remove {show.name}?</h3>
        <p>This removes the show and its watch history from your library.</p>
        <div>
          <button autoFocus onClick={() => dialog.current?.close()}>
            Keep show
          </button>
          <button
            onClick={() => {
              dialog.current?.close();
              confirmRemoval.current?.({ kind: "remove" });
            }}
          >
            Confirm removal
          </button>
        </div>
      </dialog>
    </section>
  );
}
export function ShowPage({
  show,
  onChange,
  streaming,
  readTrailer,
  readEdition,
  seasonStreaming,
  finish,
  today = new Date().toISOString().slice(0, 10),
}: {
  show: LibraryShow;
  onChange: (action: ShowAction) => Promise<ShowChangeResult>;
  today?: string;
  streaming?: ReactNode;
  readTrailer?: ReadTrailer | undefined;
  readEdition?: ReadEdition | undefined;
  seasonStreaming?: SeasonStreaming | undefined;
  finish?: Ballot;
}) {
  const ordered = [...show.episodes].sort(inStoryOrder);
  const confirmed = ordered.find((e) => isReadyEpisode(e, today));
  const { article, change } = useWatchMotion(show, confirmed, today, onChange);
  const { run, pending, feedback } = useShowActions(show, change);
  const episodes = ordered.map((e) =>
    pending?.kind === "episode" && pending.episodeId === e.tmdbId
      ? { ...e, watched: pending.watched }
      : e,
  );
  const regular = episodes.filter((e) => e.seasonNumber > 0);
  const next = regular.find((e) => isReadyEpisode(e, today));
  const current = (next ?? regular.find((e) => !e.watched) ?? regular.at(-1))?.seasonNumber;
  const [selection, select] = useEntryText("show-season", "auto");
  const season =
    episodes.find((e) => String(e.seasonNumber) === selection)?.seasonNumber ?? current;
  return (
    <article ref={article} className="show-page" data-stock={stockFor(show.tmdbId)}>
      <ShowHero
        show={show}
        today={today}
        finish={finish}
        streaming={streaming}
        readTrailer={readTrailer}
        edition={
          readEdition && (
            <ShowEditionLine
              key={JSON.stringify([show.tmdbId, season])}
              season={season}
              id={show.tmdbId}
              read={readEdition}
            />
          )
        }
        next={confirmed}
        saving={pending?.kind === "episode" && pending.episodeId === confirmed?.tmdbId}
        pending={pending !== null}
        onWatch={() => {
          if (confirmed) run({ kind: "episode", episodeId: confirmed.tmdbId, watched: true });
        }}
      />
      <SeasonGuide
        seasonStreaming={seasonStreaming}
        seriesName={show.name}
        episodes={episodes}
        selected={selection === "closed" ? undefined : season}
        select={select}
        next={next}
        today={today}
        pending={pending !== null}
        saving={pending?.kind === "episode" ? pending.episodeId : undefined}
        run={run}
      />
      <ShowSettings show={show} run={run} pending={pending !== null} />
      {feedback}
    </article>
  );
}
