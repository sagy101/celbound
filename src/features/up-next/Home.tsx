import { useCinema } from "../cinema/context";
import { episodePlay } from "../cinema/controls/EpisodePlay";
import type { PointerEvent } from "react";
import type { EpisodeReceipt } from "../show/tracking";
import { ScreentoneBloom } from "../../ui/effects/screentone-bloom";
import { episodeCode } from "../show/components/show-print";
import { useWatchFeedback } from "../show/components/watch-feedback";
import { ContinueWatching, type EpisodePrint, type ReadyEpisode } from "../../ui/episodes";
import { undoNotice, type UndoOutcome } from "../show/undo-message";
import { Contents } from "./Contents";
import type { makeFeed } from "./feed";
import "./cover-ink.css";
import { useQueueMotion } from "./use-queue-motion";
import "./watch-motion.css";

// Hybrid screens can keep :hover after a tap. Let the next mouse movement
// restore hover, and clear touch ink even before scrolling cancels the pointer.
function pressCover(event: PointerEvent<HTMLDivElement>) {
  if (!event.isPrimary || !(event.target instanceof Element)) return;
  const link = event.target.closest(".stock-card h3 a");
  if (!link) return;
  const touch = event.pointerType === "touch";
  link.toggleAttribute("data-touch", touch);
  link.toggleAttribute("data-pressed", touch && event.type === "pointerdown");
}

type Change = { id: string; show: string; code: string; target: string } & (
  { kind: "mark" } | { kind: "restore"; token: string; keyboard: boolean }
);
interface Props {
  feed: ReturnType<typeof makeFeed> & { catalogConfigured?: boolean };
  save: (
    id: number,
  ) => Promise<(EpisodeReceipt & { refresh?: Promise<void> }) | { conflict: true }>;
  onKeyboardUndoAway?: (result: Promise<UndoOutcome>) => void;
  restore: (token: string) => Promise<UndoOutcome & { refresh?: Promise<void> }>;
}
function targetOf(item: EpisodePrint) {
  return item.showHref ?? item.id;
}
export function Home({ feed, save, restore, onKeyboardUndoAway }: Props) {
  const cinema = useCinema();
  const { feedback, begin, finish, pending, queueReturn } = useWatchFeedback();
  const { cover, prepare, noteInteraction } = useQueueMotion(
    feed.queue,
    queueReturn,
    (target) => !!pending(target),
  );
  async function apply(change: Change) {
    const { target } = change;
    function onKeyboardReturn() {
      queueReturn.current?.(target);
    }
    if (
      !begin(
        target,
        change.kind === "restore" ? "Undoing watch change…" : `Saving ${change.show}…`,
        change.kind === "mark"
          ? { kind: "episode", episodeId: Number(change.id), watched: true }
          : { kind: "other" },
      )
    )
      return;
    const confirm = prepare(
      target,
      change.id,
      change.kind === "mark",
      change.kind === "restore" && change.keyboard,
    );
    try {
      if (change.kind === "mark") {
        const result = await save(Number(change.id));
        if ("conflict" in result) {
          finish(target, {
            kind: "saved",
            message: change.show + " changed. Kept the latest progress.",
            onKeyboardReturn,
          });
          return;
        }
        const { undoToken: token, milestone } = result;
        if (token) {
          confirm();
          const airing =
            milestone === "caught-up"
              ? feed.upcoming.find((item) => item.showHref === target)?.airDate
              : null;
          finish(target, {
            kind: "saved",
            message: airing
              ? `${change.show} · ${change.code} · Next ${airing}`
              : `${change.show} marked watched · ${change.code}`,
            markedWatched: true,
            refresh: result.refresh,
            milestone,
            undo: (keyboard) => {
              void apply({ ...change, kind: "restore", token, keyboard });
            },
          });
        } else
          finish(target, { kind: "saved", message: "Already marked watched.", onKeyboardReturn });
      } else {
        const restoring = restore(change.token);
        if (change.keyboard && !queueReturn.current) onKeyboardUndoAway?.(restoring);
        const outcome = await restoring;
        if (outcome.restored) confirm();
        finish(target, { kind: "saved", ...undoNotice(outcome), refresh: outcome.refresh });
      }
    } catch (error) {
      // v0.1.5 rejects the new revision field. Resending it cannot succeed.
      if (
        change.kind === "mark" &&
        error instanceof Error &&
        error.message.includes('"unrecognized_keys"') &&
        error.message.includes('"expected"')
      ) {
        finish(target, {
          kind: "error",
          message: "Watch not saved. Reload and mark again. · " + change.show,
          reload: true,
          onKeyboardReturn,
        });
        return;
      }
      finish(target, {
        kind: "error",
        ...(change.kind === "restore"
          ? { undo: true, message: "Couldn’t restore " + change.show + "." }
          : { message: "Couldn’t save " + change.show + ".", onKeyboardReturn }),
        retry: (keyboard) => {
          void apply(change.kind === "restore" ? { ...change, keyboard } : change);
        },
      });
    }
  }
  function marking(item: EpisodePrint) {
    const action = pending(targetOf(item));
    return action?.kind === "episode" && action.watched && action.episodeId === Number(item.id);
  }
  // Preview the next title immediately, but leave the ink and final card in place until saved.
  const saving = new Map<string, ReadyEpisode>();
  const cards = feed.queue.map(({ current, next, expected }) => {
    if (!marking(current))
      return {
        ...current,
        watchKey: JSON.stringify([current.id, expected]),
        stale: pending(targetOf(current))?.kind === "refresh",
      };
    saving.set(next?.id ?? current.id, current);
    if (!next) return current;
    return next.season === current.season ? { ...next, watched: current.watched } : next;
  });
  const arrivals = feed.arrivals.filter((item) => !marking(item));
  const busy = cards.filter((item) => pending(targetOf(item))).map((item) => item.id);
  const playback =
    cinema?.status === "connected"
      ? feed.queue.map(({ current, expected, ambiguous }) => {
          if (ambiguous) return null;
          return episodePlay(
            cinema,
            {
              showId: expected.showId,
              episodeId: Number(current.id),
              addedAt: expected.addedAt,
              season: current.season,
              episode: current.episode,
              intent: "queue",
            },
            !!pending(targetOf(current)),
            { showName: current.show },
          );
        })
      : undefined;
  if (feed.empty && feed.catalogConfigured === false)
    return (
      <section className="issue-section issue-empty">
        <h2>Start your library</h2>
        <p>Set the TMDB read token to search for anime and add shows.</p>
      </section>
    );
  return (
    <>
      <div
        className="weekly-cover"
        data-queue-with-lists={cards.length > 1 && arrivals.length > 0 && feed.upcoming.length > 0}
        ref={cover}
        onPointerDownCapture={noteInteraction}
        onWheelCapture={noteInteraction}
        onKeyDownCapture={noteInteraction}
        onPointerDown={pressCover}
        onPointerMove={pressCover}
        onPointerUp={pressCover}
        onPointerCancel={pressCover}
      >
        {cards.length ? (
          <ScreentoneBloom>
            <ContinueWatching
              episodes={cards}
              pendingIds={busy}
              playback={playback}
              saving={saving}
              onWatch={(id) => {
                const item = cards.find((c) => c.id === id);
                if (item)
                  void apply({
                    id,
                    show: item.show,
                    code: episodeCode(item.season, item.episode),
                    target: targetOf(item),
                    kind: "mark",
                  });
              }}
            />
          </ScreentoneBloom>
        ) : (
          <section className="issue-section issue-empty">
            <h2 tabIndex={-1}>{feed.empty ? "Pick your first show" : "You’re caught up"}</h2>
            <p>
              {feed.empty
                ? "Add a series and mark where you left off. Your next episode will appear here."
                : "No new episodes are ready in Continue watching."}
            </p>
            <a className="paper-button" href={feed.empty ? "/search" : "/library"}>
              {feed.empty ? "Find a show" : "Browse Library"}
            </a>
          </section>
        )}
        <Contents arrivals={arrivals} upcoming={feed.upcoming} />
      </div>
      {feedback}
    </>
  );
}
