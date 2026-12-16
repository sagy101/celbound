import { canAnimate } from "../../../ui/effects/motion-policy";
import { stampWatch, rollWatch, fillWatch, stopWatch } from "../../../ui/watch-motion";
import { useLayoutEffect, useRef } from "react";
import { inWatchRange } from "../../../domain/watch-range";
import type { LibraryEpisode, LibraryShow } from "../types";
import type { ShowAction, ShowChangeResult } from "./show-actions";
import { showFacts } from "./show-print";
import "./watch-motion.css";

type Scope = Extract<ShowAction, { kind: "episode" | "season" | "upTo" }>;
interface Frame {
  show: LibraryShow;
  next: number | undefined;
}
interface Change {
  before: Frame;
  scope: Scope;
  undo: boolean;
  title: Node | undefined;
}

function includes(scope: Scope, e: LibraryEpisode, today: string) {
  if (scope.kind === "episode") return scope.episodeId === e.tmdbId;
  if (scope.kind === "season") return scope.seasonNumber === e.seasonNumber;
  return inWatchRange(e, { ...scope, kind: "episode" }, today);
}

function printChange(
  root: HTMLElement,
  { before, scope, undo, title }: Change,
  after: Frame,
  today: string,
) {
  const forward = (scope.kind === "upTo" || scope.watched) !== undo;
  const previous = new Map(before.show.episodes.map((e) => [e.tmdbId, e.watched]));
  const changed = new Set(
    after.show.episodes
      .filter(
        (e) =>
          e.watched === forward && previous.get(e.tmdbId) === !forward && includes(scope, e, today),
      )
      .map((e) => e.tmdbId),
  );
  if (!changed.size) return;
  root.querySelectorAll<HTMLElement>("[data-watch-episode]").forEach((tick) => {
    if (changed.has(Number(tick.dataset.watchEpisode))) stampWatch(tick, forward, undo);
  });
  const from = showFacts(before.show, today).progress;
  const to = showFacts(after.show, today).progress;
  const progress = root.querySelector(".show-readout progress");
  if (progress) fillWatch(progress, from, to);
  if (before.next === after.next) return;
  const tick = root.querySelector(".show-next-tick");
  if (tick) stampWatch(tick, forward, undo);
  const copy = root.querySelector(".show-next-copy");
  if (copy) rollWatch(copy, forward, title);
  else {
    const prompt = root.querySelector(".show-finish-prompt, .show-current");
    if (prompt) rollWatch(prompt, forward);
  }
}

// Router refresh and the write receipt may reach React in either order.
// Match them once, on this mounted Show, even for Undo's earlier callback.
export function useWatchMotion(
  show: LibraryShow,
  next: LibraryEpisode | undefined,
  today: string,
  save: (action: ShowAction) => Promise<ShowChangeResult>,
) {
  const article = useRef<HTMLElement>(null);
  const frame = useRef<Frame>({ show, next: next?.tmdbId });
  const ready = useRef<Change | null>(null);
  const scope = useRef<Scope | null>(null);
  useLayoutEffect(() => {
    frame.current = { show, next: next?.tmdbId };
    const change = ready.current;
    if (!change || change.before.show === show) return;
    ready.current = null;
    if (article.current && change.before.show.tmdbId === show.tmdbId && canAnimate())
      printChange(article.current, change, frame.current, today);
  });
  async function change(action: ShowAction) {
    ready.current = null;
    if (article.current) stopWatch(article.current);
    const title = canAnimate()
      ? article.current?.querySelector(".show-next-copy")?.cloneNode(true)
      : undefined;
    const before = frame.current;
    const result = await save(action);
    if (
      result?.undoToken &&
      (action.kind === "episode" || action.kind === "season" || action.kind === "upTo")
    ) {
      scope.current = action;
      ready.current = { before, scope: action, undo: false, title };
    } else if (action.kind === "restore" && result?.undo?.restored && scope.current) {
      ready.current = { before, scope: scope.current, undo: true, title };
    }
    return result;
  }
  return { article, change };
}
