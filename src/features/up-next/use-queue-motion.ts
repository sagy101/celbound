import { useImperativeHandle, useLayoutEffect, useRef, type RefObject } from "react";
import { canAnimate } from "../../ui/effects/motion-policy";
import { cancelOnInput } from "../../ui/focus-visible";
import type { ReadyEpisode } from "../../ui/episodes";
import { fillWatch, rollWatch, stampWatch, stopWatch } from "../../ui/watch-motion";
import type { UndoFocus } from "../show/components/watch-feedback";
import type { QueueEntry } from "./feed";

interface Turn {
  before: ReadyEpisode | undefined;
  expected: string | undefined;
  forward: boolean;
  focus: { index: number; top: number; move: boolean } | null;
}
function findCard(root: HTMLElement, id: string) {
  return root.querySelector(`[data-ready-episode="${CSS.escape(id)}"]`);
}
function restoreFocus(root: HTMLElement, focus: Turn["focus"], next: ReadyEpisode | undefined) {
  // A confirmed finish unmounts its tick. Keep keyboard readers at that slot,
  // without lending a watch stamp to a different series.
  if (
    focus?.top === window.scrollY &&
    document.activeElement === document.body &&
    document.visibilityState === "visible"
  ) {
    const titles = root.querySelectorAll<HTMLElement>(".stock-card h3 a");
    const destination = next
      ? findCard(root, next.id)?.querySelector<HTMLElement>(".tick")
      : (titles[Math.min(focus.index, titles.length - 1)] ??
        root.querySelector<HTMLElement>(".issue-empty h2"));
    if (focus.move) destination?.focus({ preventScroll: true });
    // Snap can follow the next show when Undo reinserts the previous one.
    // Reveal a clipped card without displacing its neighbors when already visible.
    const card = destination?.closest<HTMLElement>(".stock-card");
    const rail = card?.parentElement;
    if (card && rail) {
      const left = card.offsetLeft - rail.scrollLeft;
      if (left < -1 || left + card.offsetWidth > rail.clientWidth + 1)
        rail.scrollTo({ left: card.offsetLeft, behavior: "instant" });
    }
    if (focus.move && destination) revealTarget(destination, card);
    // Undo can restore a taller title than the one it replaces, even with
    // Watch still in reach. Make room for it without stealing focus.
    const restored = next && card?.querySelector<HTMLElement>("h3 a");
    if (restored) revealTarget(restored, card);
  }
}
// Finish clearance before a quick Undo samples the scroll position. The
// stamp and episode turn carry the motion independently.
function revealTarget(destination: HTMLElement, card: HTMLElement | null | undefined) {
  const box = destination.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const center = box.y + box.height / 2;
  const points = card ? [center, box.top + 1, box.bottom - 1] : [center];
  const hits = points.map((y) => document.elementFromPoint(x, y));
  if (destination.matches(":focus-visible")) {
    if (hits.some((hit) => !destination.contains(hit)))
      destination.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    return;
  }
  // A wrapped receipt can hide the new title. Move only as far as needed
  // and keep the adjacent Watch check reachable even for very tall titles.
  const receipt = hits.map((hit) => hit?.closest(".undo-toast")).find(Boolean);
  const tick = card?.querySelector(".tick");
  if (!receipt || !tick) return;
  const overlap = box.bottom - receipt.getBoundingClientRect().top;
  const space = tick.getBoundingClientRect().top;
  if (overlap > 0 && space > 0)
    window.scrollBy({
      top: Math.min(Math.ceil(overlap) + 1, Math.floor(space)),
      behavior: "instant",
    });
}
function turnFrame(card: Element, forward: boolean) {
  if (!canAnimate()) return;
  if (forward) {
    // The shared stamp retires after 350 ms. Leave a late save on the
    // already visible next frame instead of replaying its entrance.
    const film = card.querySelector<HTMLElement>(".print-film:not([data-inset])");
    if (film && Number(film.getAnimations()[0]?.currentTime) < 100) film.dataset.strip = "";
    return;
  }
  const art = card.querySelector(".card-art > :is(img, .missing-art)");
  art?.animate(
    [
      { filter: "grayscale(1)", opacity: 0.65 },
      { filter: "none", opacity: 1 },
    ],
    {
      id: "watch-rewind",
      duration: 225,
      easing: "cubic-bezier(.18,.76,.28,1)",
    },
  );
}
function turn(root: HTMLElement, { before, forward, focus }: Turn, next: ReadyEpisode | undefined) {
  restoreFocus(root, focus, next);
  if (!next) {
    const end = root.querySelector(".issue-empty h2");
    if (end) rollWatch(end, true);
    return;
  }
  const card = findCard(root, next.id);
  if (!card) return;
  turnFrame(card, forward);
  const tick = card.querySelector(".tick");
  if (tick) stampWatch(tick, forward, !forward);
  for (const text of card.querySelectorAll(".numeral, .episode-name")) rollWatch(text, forward);
  const progress = card.querySelector("progress");
  if (progress && before?.season === next.season)
    fillWatch(
      progress,
      before.watched / Math.max(1, before.total),
      next.watched / Math.max(1, next.total),
    );
}

// Commit only the same series and destination that the reader acted on. Undo and
// Retry can outlive the render that made them, so read the latest confirmed queue.
export function useQueueMotion(
  queue: QueueEntry[],
  queueReturn: RefObject<((target: string, undo?: UndoFocus) => void) | null>,
  busy: (target: string) => boolean,
) {
  const cover = useRef<HTMLDivElement>(null);
  // Native snap can move after Undo reinserts a card. Only intervening input
  // should cancel the reveal, including a swipe made while the save is in flight.
  const interaction = useRef(0);
  function noteInteraction() {
    interaction.current++;
  }
  const latest = useRef(queue);
  // Retry and Undo remove their buttons before the new Watch action is enabled.
  // Keep only the last keyboard request and resolve it against the refreshed queue.
  const returning = useRef<{
    target: string;
    undo: UndoFocus | undefined;
    top: number;
    index: number;
  } | null>(null);
  const ready = useRef(new Map<string, Turn>());
  useImperativeHandle(
    queueReturn,
    () => (target: string, undo?: UndoFocus) => {
      const index = latest.current.findIndex(({ current }) => current.showHref === target);
      returning.current = { target, undo, top: window.scrollY, index: Math.max(0, index) };
    },
    [],
  );
  useLayoutEffect(() => {
    const request = returning.current;
    if (!request) return;
    const next = queue.find(({ current }) => current.showHref === request.target)?.current;
    // A Retry receipt can arrive one render before the finished card leaves.
    const change = ready.current.get(request.target);
    if (!busy(request.target) && (!change || change.before?.id !== next?.id)) {
      returning.current = null;
      if (request.undo && (!request.undo.restored || request.undo.id !== next?.id)) return;
      if (cover.current) restoreFocus(cover.current, { ...request, move: true }, next);
      return;
    }
    // A fling started before Enter can keep moving without another input event.
    return cancelOnInput(() => {
      returning.current = null;
    }, cover.current?.querySelector(".episode-rail"));
  });
  useLayoutEffect(() => {
    latest.current = queue;
    for (const [target, change] of ready.current) {
      const after = queue.find(({ current }) => current.showHref === target)?.current;
      if (after?.id === change.before?.id) continue;
      ready.current.delete(target);
      if (cover.current && after?.id === change.expected) turn(cover.current, change, after);
    }
  });
  function prepare(target: string, id: string, forward: boolean, keyboardUndo: boolean) {
    ready.current.delete(target);
    const started = interaction.current;
    const entry = latest.current.find(({ current }) => current.showHref === target);
    const card = cover.current && entry && findCard(cover.current, entry.current.id);
    if (card) stopWatch(card);
    // A receipt can outlive its original queue. Only the mounted queue can
    // focus the restored episode once its refresh releases the Watch button.
    const undo = keyboardUndo ? { id, restored: false } : null;
    if (undo) queueReturn.current?.(target, undo);
    const move = forward && !entry?.next && card?.querySelector(".tick") === document.activeElement;
    const focus =
      move || (!forward && !entry && !keyboardUndo)
        ? { index: entry ? latest.current.indexOf(entry) : 0, top: window.scrollY, move }
        : null;
    return () => {
      if (forward && entry?.current.id !== id) return;
      if (undo) undo.restored = true;
      ready.current.set(target, {
        before: entry?.current,
        expected: forward ? entry?.next?.id : id,
        forward,
        focus: started === interaction.current ? focus : null,
      });
    };
  }
  return { cover, prepare, noteInteraction };
}
