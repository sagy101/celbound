import { exposed } from "../../ui/focus-visible";
import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";

const episodes = "[data-airing]";
const groups = [episodes, ".calendar-day", ".calendar-fold button, .calendar-fold a"];

// A refresh can remove an episode, its entire agenda or a date shortcut.
// Keep the reader in the same group and follow individual episodes by ID.
export function useAiringFocus(page: RefObject<HTMLDivElement | null>, start: string) {
  const lastEpisode = useRef<HTMLElement | null>(null);
  const last = useRef<{
    element: HTMLElement;
    group: string;
    position: number;
    start: string;
  } | null>(null);
  const items = (group: string) =>
    Array.from(page.current?.querySelectorAll<HTMLElement>(group) ?? []);
  useLayoutEffect(() => {
    const previous = last.current;
    if (!previous || previous.element.isConnected) return;
    last.current = null;
    if (start !== previous.start || document.activeElement !== document.body) return;
    const rows = items(previous.group);
    const id = previous.element.dataset.airing;
    const moved = id ? rows.find((row) => row.dataset.airing === id) : undefined;
    const target =
      moved ??
      rows[Math.min(previous.position, rows.length - 1)] ??
      page.current?.querySelector<HTMLElement>(".calendar-title");
    target?.focus();
  });
  function rememberFocus({ target }: FocusEvent<HTMLDivElement>) {
    const group = groups.find((selector) => target.matches(selector));
    if (group === episodes) lastEpisode.current = target;
    if (group)
      last.current = { element: target, group, position: items(group).indexOf(target), start };
  }
  function forgetFocus() {
    last.current = null;
  }
  function retryTarget() {
    const previous = lastEpisode.current;
    return previous?.isConnected && exposed(previous) ? previous : items(episodes).find(exposed);
  }
  return { rememberFocus, forgetFocus, retryTarget };
}
