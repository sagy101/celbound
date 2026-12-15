import { isNavigationClick } from "../../ui/navigation-click";
import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";
import { useEntryText } from "../../ui/entry-memory";
import { exposed } from "../../ui/focus-visible";

// A distant month may still be loading when the router restores the document offset.
export function useAiringReturn(
  page: RefObject<HTMLDivElement | null>,
  start: string,
  ready: boolean,
  rememberDate: () => void,
) {
  const [saved, save] = useEntryText("opened-airing", "");
  const arrival = useRef(saved);
  useLayoutEffect(() => {
    if (!arrival.current) return;
    function consume() {
      arrival.current = "";
      save("");
    }
    // Fresh visits, other controls and deliberate blurs take priority over a late response.
    const interrupt = new AbortController();
    const { signal } = interrupt;
    for (const event of ["focusin", "pointerdown", "keydown", "wheel"])
      document.addEventListener(event, consume, { signal, once: true });
    const frame = ready
      ? requestAnimationFrame(() => {
          const [period, id, position, top, source] = arrival.current.split(":");
          interrupt.abort();
          consume();
          const host = page.current;
          if (
            !host ||
            start !== period ||
            document.activeElement !== document.body ||
            document.querySelector("dialog[open]")
          )
            return;
          const rows = Array.from(host.querySelectorAll<HTMLElement>("[data-airing]"));
          const target =
            rows.find((row) => row.dataset.airing === id) ??
            rows[Math.min(Number(position), rows.length - 1)] ??
            host.querySelector<HTMLElement>(".calendar-title");
          if (!target) return;
          target.focus({ preventScroll: true });
          window.scrollBy({
            top: target.getBoundingClientRect().top - Number(top),
            behavior: "instant",
          });
          if (source === "keyboard" && !exposed(target))
            target.scrollIntoView({ block: "center", behavior: "instant" });
        })
      : 0;
    return () => {
      interrupt.abort();
      cancelAnimationFrame(frame);
    };
  }, [page, ready, start, save]);

  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (!isNavigationClick(event)) return;
    rememberDate();
    const link = event.currentTarget;
    const position = Array.from(page.current?.querySelectorAll("[data-airing]") ?? []).indexOf(
      link,
    );
    save(
      [
        start,
        link.dataset.airing,
        position,
        link.getBoundingClientRect().top,
        event.detail === 0 ? "keyboard" : "pointer",
      ].join(":"),
    );
  }
  return open;
}
