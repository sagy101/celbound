import { jumpsAcrossShelf } from "./use-opening-shelf";

// Keep all links and commands. Format through the bookmark at natural height
// so Watch, Back and keyboard focus never need a second scroll correction.
export function turnShelf(grid: HTMLElement, book: Element, layout: string) {
  const rows = Array.from(grid.children);
  const tail = rows.slice(rows.indexOf(book) + 25);
  if (tail.length < 72) return;
  for (const row of tail) row.setAttribute("data-distant", "");

  function expand(count: number) {
    for (const tile of tail.splice(0, count)) tile.removeAttribute("data-distant");
  }
  function jump(event: KeyboardEvent) {
    if (jumpsAcrossShelf(event)) finish();
  }
  function focus(event: FocusEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.closest("[data-distant]")) return;
    // Native focus may have scrolled to the old offset before focusin.
    finish();
    target.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  // Chromium can expand the newly visible rows before it fires scroll.
  // Remember the last rendered end so a drag to that limit still reaches it.
  const page = document.documentElement;
  let end = page.scrollHeight - page.clientHeight;
  // A fling can outrun the batches. Resolve the remaining heights before
  // painting a distant title that would move as earlier rows settle.
  function scroll() {
    const first = tail[0];
    if (!first || first.getBoundingClientRect().top > innerHeight) return;
    const atEnd =
      Math.abs(end - window.scrollY) <= 1 ||
      page.scrollHeight - page.clientHeight - window.scrollY <= 1;
    finish();
    // A drag to the end means the last title, even when larger type expands the rows.
    if (atEnd) window.scrollTo({ top: page.scrollHeight, behavior: "instant" });
  }
  function finish() {
    cancelAnimationFrame(frame);
    document.removeEventListener("keydown", jump);
    window.removeEventListener("scroll", scroll);
    grid.removeEventListener("focusin", focus, true);
    expand(tail.length);
  }
  function next() {
    expand(layout === "Spines" ? 32 : 72);
    if (tail.length) {
      end = page.scrollHeight - page.clientHeight;
      frame = requestAnimationFrame(next);
    } else finish();
  }
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(next);
  });
  document.addEventListener("keydown", jump);
  window.addEventListener("scroll", scroll);
  grid.addEventListener("focusin", focus, true);
  return finish;
}
