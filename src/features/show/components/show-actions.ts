import { cancelOnInput, clearReceipt, exposed } from "../../../ui/focus-visible";
import { previousServer } from "../previous-server";
import type { EpisodeReceipt } from "../tracking";
import { useWatchFeedback } from "./watch-feedback";
import { useLayoutEffect, useRef } from "react";
import { undoNotice, type UndoOutcome } from "../undo-message";
import { episodeCode } from "./show-print";
import type { LibraryShow } from "../types";

type WatchAction =
  | { kind: "episode"; episodeId: number; watched: boolean }
  | { kind: "season"; seasonNumber: number; watched: boolean }
  | { kind: "upTo"; seasonNumber: number; episodeNumber: number };
export type ShowAction =
  | WatchAction
  | { kind: "restore"; token: string }
  | { kind: "status"; status: LibraryShow["manualStatus"] }
  | { kind: "refresh" }
  | { kind: "remove" };
export type ShowChangeResult =
  (Partial<EpisodeReceipt> & { undo?: UndoOutcome; refresh?: Promise<void> }) | undefined;
const messages = {
  season: "Season updated",
  upTo: "Episodes marked watched",
  refresh: "Metadata refreshed",
  status: "Tracking status updated",
  remove: "Show removed",
  restore: "Watch history restored",
};
interface Submitter {
  showId: number;
  addedAt: string;
  button: HTMLButtonElement;
  hero: Element | null;
}

// A differently sized cover can change the document offset while the
// browser keeps this exact episode anchored under the reader.
function moved(origin: Submitter & { top: number; scrollY: number; undoEnd: number | null }) {
  return (
    origin.scrollY !== window.scrollY &&
    Math.abs(origin.button.getBoundingClientRect().top - origin.top) > 2 &&
    // Undo can resize the cover while the browser keeps the document end in place.
    origin.undoEnd !== document.documentElement.scrollHeight - window.scrollY
  );
}

export function useShowActions(
  show: LibraryShow,
  onChange: (action: ShowAction) => Promise<ShowChangeResult>,
) {
  const target = "/show/" + String(show.tmdbId);
  const { begin, finish, feedback, pending: pendingFor } = useWatchFeedback();
  const pending = pendingFor(target);
  // Native disabling blurs the submitting button while a request is in flight.
  const submitter = useRef<
    | (Submitter & {
        top: number;
        scrollY: number;
        rangeUndo: boolean;
        undoEnd: number | null;
        guideSave: boolean;
        awaitingRefresh?: LibraryShow;
      })
    | null
  >(null);
  const latestShow = useRef(show);
  useLayoutEffect(() => {
    latestShow.current = show;
    const origin = submitter.current;
    if (pending) {
      if (!origin?.button.closest(".show-guide")) return;
      const stop = cancelOnInput(() => {
        submitter.current = null;
      });
      if (!origin.guideSave && origin.undoEnd === null) return stop;
      // Rotation can reflow the list and re-anchor the page while Watch is disabled.
      const resize = () => {
        origin.top = origin.button.getBoundingClientRect().top;
        origin.scrollY = window.scrollY;
      };
      // Remember a separate scroll even if the viewport resizes again.
      const scroll = () => {
        if (moved(origin)) submitter.current = null;
      };
      window.addEventListener("scroll", scroll);
      if (origin.guideSave) window.addEventListener("resize", resize);
      return () => {
        window.removeEventListener("scroll", scroll);
        window.removeEventListener("resize", resize);
        stop();
      };
    }
    // Navigation can resolve before the refreshed show is rendered. Avoid moving
    // focus to a stale Next button that will disappear on the next render.
    if (origin?.awaitingRefresh === show) return;
    submitter.current = null;
    if (
      origin?.showId !== show.tmdbId ||
      origin.addedAt !== show.addedAt ||
      document.activeElement !== document.body ||
      document.visibilityState !== "visible"
    )
      return;
    // The optimistic final tick removes its button. Stay within its original hero
    // and focus the optional group on success or the reinstated button on failure.
    const destination = origin.button.isConnected
      ? origin.button
      : origin.hero?.querySelector<HTMLElement>(".show-next, .show-finish, .show-current");
    if (!destination?.isConnected) return;
    const guide = destination.closest(".show-guide");
    if (guide && !origin.rangeUndo && moved(origin)) return;
    destination.focus({ preventScroll: true });
    if (guide && destination.matches(":focus-visible")) {
      clearReceipt(destination);
      // After rotation the old receipt margin can exceed the viewport. Align a hidden
      // command to the top so that margin cannot push it offscreen again.
      if (!exposed(destination))
        destination.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [pending, show]);
  async function apply(action: ShowAction, source: Submitter | null = null, keyboardUndo = false) {
    const isUndo = action.kind === "restore";
    if (
      !begin(
        target,
        isUndo ? "Undoing watch change…" : workingLabel(action, show),
        action.kind === "episode" ? action : { kind: "other" },
        show.name,
      )
    )
      return;
    const button = document.activeElement;
    const before = latestShow.current;
    const rangeUndo = isUndo && source?.button.matches(".show-range") === true;
    const origin = isUndo
      ? keyboardUndo
        ? source
        : null
      : button instanceof HTMLButtonElement
        ? {
            showId: show.tmdbId,
            addedAt: show.addedAt,
            button,
            hero: button.matches(".show-next") ? button.closest(".show-hero") : null,
          }
        : null;
    submitter.current = origin && {
      ...origin,
      rangeUndo,
      undoEnd:
        isUndo && origin.button.matches(".show-episode-tick")
          ? document.documentElement.scrollHeight - window.scrollY
          : null,
      guideSave:
        action.kind === "episode" && origin.button.matches(".show-episode-tick:focus-visible"),
      top: origin.button.getBoundingClientRect().top,
      scrollY: window.scrollY,
    };
    try {
      const result = await onChange(action);
      if (submitter.current?.hero && (action.kind === "episode" || result?.undo?.restored))
        submitter.current.awaitingRefresh = before;
      const message =
        action.kind === "episode"
          ? action.watched
            ? "Episode marked watched"
            : "Episode marked unwatched"
          : messages[action.kind];
      const token = result?.undoToken;
      finish(target, {
        kind: "saved",
        refresh: result?.refresh,
        ...(result?.undo
          ? undoNotice(result.undo)
          : { message: token === null ? "Watch status unchanged." : message }),
        ...(token
          ? {
              milestone:
                action.kind === "episode" && action.watched ? (result.milestone ?? null) : null,
              markedWatched:
                action.kind === "upTo" ||
                ((action.kind === "episode" || action.kind === "season") && action.watched),
              undo: (keyboard) => {
                void apply({ kind: "restore", token }, origin, keyboard);
              },
            }
          : {}),
      });
    } catch (error) {
      if (error instanceof Error && previousServer(error, "action")) {
        finish(target, {
          kind: "error",
          message: "Show not changed. Reload and try again.",
          reload: true,
        });
        return;
      }
      // Leave focus on Retry undo while the range is still unchanged.
      if (submitter.current?.rangeUndo) submitter.current = null;
      finish(target, {
        kind: "error",
        message: error instanceof Error ? error.message : "Could not save this change.",
        ...(isUndo
          ? {
              retry: (keyboard) => {
                void apply(action, source, rangeUndo ? keyboard : keyboardUndo);
              },
              undo: true,
            }
          : {}),
      });
    }
  }
  return {
    pending,
    feedback,
    run: (action: ShowAction) => {
      void apply(action);
    },
  };
}
function workingLabel(action: ShowAction, show: LibraryShow) {
  switch (action.kind) {
    case "episode": {
      const target = show.episodes.find((e) => e.tmdbId === action.episodeId);
      return target
        ? `Saving ${episodeCode(target.seasonNumber, target.episodeNumber)}…`
        : "Saving episode…";
    }
    case "upTo":
      return `Marking through ${episodeCode(action.seasonNumber, action.episodeNumber)}…`;
    case "season":
      return action.seasonNumber === 0
        ? "Updating specials…"
        : `Updating season ${String(action.seasonNumber)}…`;
    case "status":
      return action.status ? `Setting status to ${action.status}…` : "Restoring automatic status…";
    case "refresh":
      return "Refreshing metadata…";
    case "remove":
      return "Removing show…";
    case "restore":
      return "Restoring watch history…";
  }
}
