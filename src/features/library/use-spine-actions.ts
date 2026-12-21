import { cancelOnInput } from "../../ui/focus-visible";
import { previousServer } from "../show/previous-server";
import { holdSlot, revealShelfFocus, type FollowTab } from "./shelf-focus";
import { markSpine } from "./shelf-motion";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { episodeCode } from "../show/components/show-print";
import { useWatchFeedback } from "../show/components/watch-feedback";
import type { SpineVersion } from "../show/spine";
import type { SpineTarget } from "../show/library-views";
import type { EpisodeReceipt } from "../show/tracking";
import { undoNotice, type UndoOutcome } from "../show/undo-message";

interface Change {
  showId: number;
  episodeId: number;
  watched: boolean;
  expected: SpineVersion;
}
export interface SpineActions {
  save: (change: Change) => Promise<EpisodeReceipt | { conflict: true }>;
  restore: (token: string) => Promise<UndoOutcome>;
  refresh?: () => Promise<void>;
}

export function useSpineActions(grid: RefObject<HTMLUListElement | null>, actions?: SpineActions) {
  const { begin, finish, feedback, pending } = useWatchFeedback();
  const [outdated, setOutdated] = useState(false);
  const focus = useRef<({ target: string } & ReturnType<typeof holdSlot>) | null>(null);
  const followTab = useRef<FollowTab | undefined>(undefined);
  const tab = useRef<{ from: EventTarget; top: number } | null>(null);
  // Wait for React to commit the refreshed shelf, even on a slow device.
  useLayoutEffect(() => {
    const slot = focus.current;
    if (!slot) return;
    tab.current = null;
    followTab.current = undefined;
    if (pending(slot.target)) {
      // A click on a receipt may leave focus on the body while the save is pending.
      const stop = cancelOnInput(() => {
        if (focus.current === slot) focus.current = null;
      });
      // A receipt resize can clamp the scroll position and a shelf refresh can
      // extend the page again before the browser dispatches the scroll event.
      const host = grid.current?.closest("main");
      const reservation = new MutationObserver(slot.clamp);
      if (host) reservation.observe(host, { attributeFilter: ["style"] });
      slot.clamp();
      window.addEventListener("scroll", slot.clamp);
      return () => {
        stop();
        reservation.disconnect();
        window.removeEventListener("scroll", slot.clamp);
      };
    } else {
      focus.current = null;
      followTab.current = slot.restore();
    }
  });
  // Native Tab scrolling starts before the new control receives focus.
  function beforeTab(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === "Tab" && followTab.current)
      tab.current = { from: event.target, top: window.scrollY };
  }
  function revealControl(
    control: HTMLElement,
    toolbar: HTMLElement | null,
    from: EventTarget | null,
  ) {
    const step = tab.current;
    tab.current = null;
    // Escape from Undo should keep a readable title at the saved scroll position.
    const returning = from instanceof Element && from.matches(".watch-undo");
    revealShelfFocus(control, toolbar, returning ? "return" : "tab");
    if (step?.from === from) followTab.current?.(step.from, control, step.top);
  }
  async function refresh() {
    try {
      await actions?.refresh?.();
      setOutdated(false);
    } catch {
      setOutdated(true);
    }
  }
  async function restore(
    target: string,
    token: string,
    name: string,
    showId: number,
    watched: boolean,
    savedSlot: typeof focus.current,
    keyboard: boolean,
  ) {
    if (!actions || !begin(target, "Restoring watch history…", { kind: "other" }, name)) return;
    const slot = keyboard && savedSlot?.isCurrent() ? savedSlot : null;
    try {
      if (slot) focus.current = slot;
      const result = await actions.restore(token);
      await refresh();
      finish(target, { kind: "saved", ...undoNotice(result) });
      if (result.restored) markSpine(grid, showId, !watched, true);
      else if (focus.current === slot) focus.current = null;
    } catch {
      if (focus.current === slot) focus.current = null;
      finish(target, {
        kind: "error",
        message: "Couldn’t restore watch history.",
        undo: true,
        retry: (retryByKeyboard) => {
          void restore(target, token, name, showId, watched, savedSlot, retryByKeyboard);
        },
      });
    }
  }
  async function mark(
    showId: number,
    name: string,
    episode: SpineTarget,
    watched: boolean,
    button?: HTMLButtonElement,
  ) {
    const target = "/show/" + String(showId);
    const code = episodeCode(episode.season, episode.episode);
    const episodeId = episode.id;
    if (
      !actions ||
      !begin(target, "Saving " + code + " · " + name + "…", { kind: "episode", episodeId, watched })
    )
      return;
    const slot = button ? { target, ...holdSlot(button, target) } : null;
    focus.current = slot;
    try {
      const result = episode.version
        ? await actions.save({
            showId,
            episodeId,
            watched,
            expected: { ...episode.version, season: episode.season, episode: episode.episode },
          })
        : null;
      await refresh();
      if (!result || "conflict" in result) {
        finish(target, {
          kind: "error",
          message: "Progress changed. Review the latest episode before marking it.",
          ...(!result ? { reload: true } : {}),
        });
        return;
      }
      const { undoToken, milestone } = result;
      if (undoToken) markSpine(grid, showId, watched);
      finish(target, {
        kind: "saved",
        message: code + (watched ? " watched" : " unwatched") + " · " + name,
        markedWatched: watched,
        milestone,
        ...(undoToken
          ? {
              undo: (keyboard) => {
                void restore(target, undoToken, name, showId, watched, slot, keyboard);
              },
            }
          : {}),
      });
    } catch (error) {
      if (error instanceof Error && previousServer(error, "expected")) {
        finish(target, {
          kind: "error",
          message: "Progress not saved. Reload and try again.",
          reload: true,
        });
        return;
      }
      finish(target, {
        kind: "error",
        message: "Couldn’t save " + code + ". Check the latest episode and retry.",
        retry: () => {
          void mark(showId, name, episode, watched);
        },
      });
      await refresh();
    }
  }
  // Let untouched cards skip renders while another volume saves.
  const latestMark = useRef(mark);
  useLayoutEffect(() => {
    latestMark.current = mark;
  });
  const markEpisode = useCallback<typeof mark>((...args) => latestMark.current(...args), []);
  return { feedback, pending, mark: markEpisode, outdated, refresh, revealControl, beforeTab };
}
