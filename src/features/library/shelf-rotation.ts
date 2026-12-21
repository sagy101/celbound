import { revealShelfFocus } from "./shelf-focus";

interface Anchor {
  tile: HTMLElement;
  before: number;
  after: number;
}

// By the time resize fires the columns have already changed. Track the book
// inside the reading area, excluding the opaque toolbar and chapter tabs.
export function watchShelfRotation(
  grid: HTMLElement,
  toolbar: HTMLElement,
  layout: string,
  clearHeights: () => void,
  remember: (tile: HTMLElement, keyboard: boolean) => void,
) {
  let font = "";
  let shelfWidth = 0;
  let width = 0;
  let height = 0;
  let offset = 0;
  let chosen: Anchor | null;
  let sampled: Anchor | null = null;
  // A sliver of artwork can remain visible through a reversal. Keep it
  // separate so it never replaces a title that comes back above the dock.
  let partial: Anchor | null = null;
  let keepPoster = false;

  function chosenBook() {
    const active = document.activeElement;
    const source = grid.contains(active)
      ? active
      : active === document.body || toolbar.contains(active)
        ? grid.querySelector("#shelf-bookmark")
        : null;
    return source?.closest<HTMLElement>("li[data-volume]") ?? null;
  }

  function measure(tile: HTMLElement | null, title?: DOMRect): Anchor | null {
    // Reading the viewport forces layout. Skip that work while a new shelf
    // is still opening and there is no active book to keep in view.
    if (!tile) return null;
    font = getComputedStyle(document.documentElement).fontSize;
    shelfWidth = grid.getBoundingClientRect().width;
    width = innerWidth;
    height = innerHeight;
    const top = toolbar.getBoundingClientRect().height;
    const dock = document.querySelector(".mast")?.getBoundingClientRect();
    const bottom = dock && dock.top > 0 ? dock.top : innerHeight;
    // Keep the chosen book until it leaves. An incidental reading anchor is
    // useful only while the title we sampled remains fully readable.
    const box = title ?? tile.getBoundingClientRect();
    offset = scrollY;
    return {
      tile,
      before: offset + (title ? box.bottom : box.top) - bottom,
      after: offset + (title ? box.top : box.bottom) - top,
    };
  }

  function focus(event: FocusEvent) {
    const tile = chosenBook();
    chosen = measure(tile);
    sampled = null;
    partial = null;
    keepPoster = false;
    // The layout button takes focus before its click. Retain the tabbed
    // column privately until the reader actually switches layouts.
    if (
      tile &&
      event.relatedTarget &&
      event.target instanceof HTMLElement &&
      tile.contains(event.target) &&
      event.target.matches(":focus-visible")
    )
      remember(tile, true);
  }

  function visible(anchor: Anchor | null) {
    return anchor && offset > anchor.before && offset < anchor.after ? anchor.tile : null;
  }

  // Reversing a drag can bring the original selection back into view.
  function reading() {
    return visible(chosen) ?? visible(sampled) ?? visible(partial);
  }

  // A held touch can rotate before scrollend. Probe at most three points
  // when leaving the reading area, keeping focus and Resume unchanged.
  function scroll() {
    if ((chosen || sampled || partial) && (width !== innerWidth || height !== innerHeight)) return;
    const next = scrollY;
    if (keepPoster && next === offset) return;
    offset = next;
    if (keepPoster && !visible(sampled)) keepPoster = false;
    if (reading() || offset === 0) return;
    const active = document.activeElement;
    if (active !== document.body && !toolbar.contains(active) && !grid.contains(active)) return;
    const bounds = grid.getBoundingClientRect();
    const top = toolbar.getBoundingClientRect().bottom;
    if (bounds.top >= top) return;
    const dock = document.querySelector(".mast")?.getBoundingClientRect();
    const bottom = dock && dock.top > 0 ? dock.top : innerHeight;
    const middle = (top + bottom) / 2;
    // When the old volume is just behind the tabs, follow a book
    // toward the opposite edge so a wider row can't bring it back.
    const edge = Math.min(48, (bottom - top) / 2);
    const probes = [top + edge, middle, bottom - edge];
    const previous = partial ?? sampled ?? chosen;
    partial = null;
    if (!previous || offset > previous.before) probes.reverse();
    let fallback: HTMLElement | undefined;
    let neighbor: HTMLElement | null = null;
    for (const y of probes) {
      const book = document
        .elementFromPoint(bounds.left + 24, y)
        ?.closest<HTMLElement>("li[data-volume]");
      if (book?.parentElement !== grid) continue;
      fallback ??= book;
      const title = book.querySelector("h3")?.getBoundingClientRect();
      if (!title || title.top < top) continue;
      if (title.bottom <= bottom) {
        sampled = measure(book, title);
        return;
      }
      // A wrapped title may run under the tabs beside a shorter, readable one.
      if (layout === "Posters" && title.top < bottom)
        neighbor = book.nextElementSibling?.closest<HTMLElement>("li[data-volume]") ?? null;
    }
    const caption = neighbor?.querySelector("h3")?.getBoundingClientRect();
    if (caption && caption.top >= top && caption.bottom <= bottom)
      sampled = measure(neighbor, caption);
    // Spines track whole rows after a resize, so replace the old row
    // when it leaves, even if the next title is temporarily clipped.
    else if (fallback && layout === "Posters") partial = measure(fallback);
    else if (fallback) sampled = measure(fallback);
  }

  // Spines disable native anchoring. A scroll can arrive before resize,
  // but a shorter page can also clamp the old offset to the new bottom.
  function pendingSpineScroll() {
    if (layout !== "Spines" || width === innerWidth || scrollY === offset) return false;
    const limit = document.documentElement.scrollHeight - innerHeight;
    return Math.abs(scrollY - Math.min(offset, limit)) >= 1;
  }

  function rotate() {
    const size = getComputedStyle(document.documentElement).fontSize;
    const textChanged = size !== font || shelfWidth !== grid.getBoundingClientRect().width;
    clearHeights();
    const reflow =
      textChanged || width !== innerWidth || (layout === "Spines" && height > innerHeight);
    const scrolled = pendingSpineScroll();
    if (scrolled) offset = scrollY;
    const active = document.activeElement;
    // A wider row can expose the old selection beside the poster we followed.
    // Keep it through small scrolls until its title leaves or focus changes.
    const tile = keepPoster && sampled ? sampled.tile : reading();
    if (tile && reflow) {
      const button = active instanceof HTMLButtonElement && tile.contains(active);
      revealShelfFocus(button ? active : tile, toolbar, "rotate");
      remember(tile, tile.contains(active) && !!active?.matches(":focus-visible"));
    }
    // A browser bar can collapse just before the columns change.
    partial = null;
    chosen = measure(chosenBook());
    const followed = tile && tile !== chosen?.tile ? tile : null;
    keepPoster = layout === "Posters" && !!followed;
    sampled = measure(
      followed,
      keepPoster ? followed?.querySelector("h3")?.getBoundingClientRect() : undefined,
    );
    if (scrolled && !tile) scroll();
  }

  // Enlarging text can move the active volume without a viewport resize.
  const observer = new ResizeObserver(() => {
    if (
      font &&
      (getComputedStyle(document.documentElement).fontSize !== font ||
        shelfWidth !== grid.getBoundingClientRect().width)
    )
      rotate();
  });
  // The count grows with rem even when both toolbar rows stay at 44 px.
  const count = toolbar.querySelector('[role="status"]');
  if (count) observer.observe(count);
  observer.observe(grid);
  chosen = measure(chosenBook());
  document.addEventListener("focusin", focus);
  window.addEventListener("scroll", scroll);
  window.addEventListener("resize", rotate);
  return () => {
    observer.disconnect();
    document.removeEventListener("focusin", focus);
    window.removeEventListener("scroll", scroll);
    window.removeEventListener("resize", rotate);
  };
}
