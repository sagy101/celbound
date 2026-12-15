import { lineupChange } from "./lineup";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { DiscoverCard } from "./types";

export interface Operation {
  id: number;
  kind: "add" | "dismiss";
}
interface Notice extends Operation {
  text: string;
  title: string;
  error: boolean;
  pending: boolean;
  inserted?: boolean;
  reload?: boolean;
}
export type Run = (card: DiscoverCard, kind: Operation["kind"], button: HTMLButtonElement) => void;

// A tab can outlive its server contract. Only relay known guidance, never
// transport errors or the serialized validator output from another version.
function pickFailure(kind: Operation["kind"], title: string, message: string) {
  const action = `Could not ${kind === "add" ? "add" : "hide"} ${title}.`;
  switch (message) {
    case "This pick has changed. Reload Discover and try again.":
    case "This sequel has changed. Reload Discover and try again.":
    case "The anime catalog has changed. Reload and try again.":
      return { text: message, reload: true };
    case "Anime verification is unavailable. Try again later.":
    case "This series has no confirmed anime match.":
    case "Set the TMDB read token to add shows.":
    case "Could not save. Try again.":
    case "Catalog unavailable":
      return { text: message };
    case "Failed to fetch":
      return { text: action + " Check your connection and try again." };
    default:
      return {
        text: action + " Reload Discover and try again.",
        reload: true,
      };
  }
}

function nextPick(card: Element) {
  for (const direction of ["nextElementSibling", "previousElementSibling"] as const) {
    for (let pick = card[direction]; pick; pick = pick[direction]) {
      const action = pick.querySelector<HTMLElement>(".discover-add:not(:disabled)");
      if (action) return action;
    }
  }
  return (
    card.closest("section")?.querySelector<HTMLElement>("h2[tabindex]") ??
    card.closest(".discover-page")?.querySelector<HTMLElement>("h2[tabindex]")
  );
}

// A grid can split the row being read when a previous card disappears.
// Keep the reader's current control, or the first visible title after a swipe.
function holdPlace(card: Element, scrolled: boolean, pending: HTMLButtonElement | null) {
  const page = card.closest(".discover-page");
  if (!page || !card.isConnected || document.querySelector("dialog[open]")) return;
  const visible = (item: Element) => {
    const box = item.getBoundingClientRect();
    return !card.contains(item) && box.bottom > 0 && box.top < innerHeight;
  };
  // Disabling the latest action gives focus back to the body until it finishes.
  const focus = document.activeElement === document.body ? pending : document.activeElement;
  const anchor =
    focus && page.contains(focus) && visible(focus)
      ? focus
      : scrolled && [...page.querySelectorAll(".discover-copy h3 a")].find(visible);
  if (!anchor) return;
  const before = anchor.getBoundingClientRect().top;
  return () => {
    if (anchor.isConnected)
      window.scrollBy({ top: anchor.getBoundingClientRect().top - before, behavior: "instant" });
  };
}

function keepActionsClear(card: Element | null | undefined) {
  const actions = card?.querySelector(".discover-actions");
  const notice = card?.closest(".discover-page")?.querySelector(".discover-notice");
  if (!actions || !notice) return;
  notice.removeAttribute("data-above");
  const row = actions.getBoundingClientRect();
  const box = notice.getBoundingClientRect();
  if (row.bottom + 6 > box.top && row.top < box.bottom) {
    notice.setAttribute("data-above", "");
    if (notice.getBoundingClientRect().bottom > row.top) notice.removeAttribute("data-above");
  }
}

export type AddPick = (tmdbId: number, animeId: number) => Promise<{ inserted: boolean }>;
type Save = (id: number, tmdbId: number) => Promise<void>;
export function usePickActions(add: AddPick, dismiss: Save) {
  const focusOwner = useRef<HTMLButtonElement | null>(null);
  const noticeTarget = useRef<HTMLElement | null>(null);
  const [hidden, setHidden] = useState<number[]>([]),
    [added, setAdded] = useState<{ tmdbId: number; id: number; inserted: boolean }[]>([]),
    [notices, setNotices] = useState<Notice[]>([]);

  async function change(card: DiscoverCard, kind: Operation["kind"], button: HTMLButtonElement) {
    const { id, title, tmdbId } = card;
    if (notices.some((n) => n.id === id && n.pending)) return;
    const article = button.closest("article");
    const volume = article ?? document.getElementById("pick-" + String(id))?.closest("article");
    // Dismiss follows the last command even when earlier requests finish later.
    noticeTarget.current = button;
    focusOwner.current = document.activeElement === button ? button : null;
    const start = {
      id,
      title,
      kind,
      pending: true,
      error: false,
      text: (kind === "add" ? "Adding " : "Hiding ") + title + "…",
    };
    flushSync(() => {
      setNotices((current) => [
        ...current.filter((n) => n.id !== id && (n.pending || n.error)),
        start,
      ]);
    });
    keepActionsClear(article);
    const startY = window.scrollY;
    const startTop = button.getBoundingClientRect().top;
    let target: HTMLElement | null | undefined = button;
    let result: Pick<Notice, "text" | "error" | "inserted" | "reload">;
    try {
      if (kind === "add") {
        const { inserted } = await add(tmdbId, id);
        flushSync(() => {
          setAdded((items) => [...items, { tmdbId, id, inserted }]);
        });
        target = article?.querySelector<HTMLElement>(".discover-add");
        result = {
          inserted,
          text: inserted ? title : title + " is already in your library",
          error: false,
        };
      } else {
        await dismiss(id, tmdbId);
        if (article) target = nextPick(article);
        result = { text: title + " hidden", error: false };
      }
    } catch (error) {
      result = {
        ...pickFailure(kind, title, error instanceof Error ? error.message : ""),
        error: true,
      };
    }
    const hide = kind === "dismiss" && !result.error;
    // An archive arriving above Upcoming can change scrollY without moving the reader.
    const scrolled =
      hide &&
      window.scrollY !== startY &&
      Math.abs(button.getBoundingClientRect().top - startTop) >= 1;
    const focused = focusOwner.current === button;
    if (focused) focusOwner.current = null;
    const restore = hide && article ? holdPlace(article, scrolled, focusOwner.current) : undefined;
    const reprint = hide ? lineupChange(button, "dismiss") : undefined;
    flushSync(() => {
      if (hide) setHidden((ids) => [...ids, id]);
      setNotices((current) =>
        current.map((n) => (n.id === id ? { ...n, ...result, pending: false } : n)),
      );
    });
    // Plan series closes its preview. Return to the corresponding card action.
    if (noticeTarget.current === button) {
      noticeTarget.current = target?.isConnected
        ? target
        : (volume?.querySelector<HTMLElement>(".discover-add") ?? null);
    }
    restore?.();
    if (
      focused &&
      !scrolled &&
      (document.activeElement === document.body || document.activeElement === button)
    )
      target?.focus({ preventScroll: target === button });
    reprint?.();
    // Only the original insertion earns a stamp, never a filter change.
    if (result.inserted) volume?.querySelector(".shelf-mark")?.setAttribute("data-seat", "");
    keepActionsClear(hide ? target?.closest("article") : volume);
  }
  const run: Run = (card, kind, button) => {
    void change(card, kind, button);
  };
  return {
    hidden,
    added,
    notices,
    run,
    clear: (keyboard: boolean) => {
      const target = noticeTarget.current;
      noticeTarget.current = null;
      flushSync(() => {
        setNotices([]);
      });
      if (keyboard)
        (target?.isConnected ? target : document.getElementById("discover-season"))?.focus();
    },
  };
}
