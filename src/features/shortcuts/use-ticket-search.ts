import { useLayoutEffect, useRef, useState } from "react";
import type { Resolution, Shortcut, ShortcutTarget } from "../../lib/shortcut";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";

export type TicketResult = "pending" | "failed" | Resolution;

export function useTicketSearch(service: Shortcut, goal: ShortcutTarget, active: boolean) {
  const [result, update] = useState<TicketResult>();
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previousHeight = useRef(0);
  useLayoutEffect(() => () => request.current?.abort(), [active]);

  // Capture the visible piece of paper, including an interrupted fold.
  function print(next?: TicketResult) {
    previousHeight.current = panel.current?.offsetHeight ?? 0;
    if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
    update(next);
  }

  useLayoutEffect(() => {
    const paper = panel.current;
    if (!paper || !canAnimate() || paper.offsetHeight === previousHeight.current) return;
    const fold = paper.animate(
      [
        { height: String(previousHeight.current) + "px" },
        { height: String(paper.offsetHeight) + "px" },
      ],
      { duration: 180, easing: "cubic-bezier(.16,1,.3,1)" },
    );
    const finish = () => {
      fold.cancel();
    };
    const stop = observeMotion(finish);
    paper.addEventListener("focusin", finish);
    return () => {
      fold.cancel();
      stop();
      paper.removeEventListener("focusin", finish);
    };
  }, [result]);

  function cancel() {
    request.current?.abort();
    request.current = null;
    print();
    trigger.current?.focus();
  }

  async function find() {
    if (!active || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    print("pending");
    try {
      const { findEpisode } = await import("./commands");
      signal.throwIfAborted();
      const found = await findEpisode(service.id, goal, signal, service);
      if (!signal.aborted) print(found);
    } catch {
      if (!signal.aborted) print("failed");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return { trigger, panel, result, find, cancel };
}
