// Keep the horizontal scroller at its natural height so it never scrolls
// vertically. Reclaim only the empty space below the visible cards. Reserve
// room for the next card over the half-stride before its leading edge enters.
export function followCards(track: HTMLElement, current: number) {
  if (track.childElementCount < 2) return;
  const cards: HTMLElement[] = [];
  for (let i = Math.max(0, current - 1); i <= current + 4; i++) {
    const card = track.children[i];
    if (card instanceof HTMLElement) cards.push(card);
  }
  const padding = parseFloat(getComputedStyle(track).paddingBottom);
  function fit() {
    const left = track.scrollLeft;
    const right = left + track.clientWidth;
    const reach = cards[0]?.offsetWidth ?? 0;
    if (!reach) return;
    let visible = 0;
    const approaching = [];
    for (const card of cards) {
      const gap = Math.max(left - card.offsetLeft - card.offsetWidth, card.offsetLeft - right);
      const height = card.offsetHeight;
      if (gap <= 0) visible = Math.max(visible, height);
      else if (gap < reach / 2) approaching.push({ gap, height });
    }
    if (!visible) return;
    let needed = visible;
    for (const { gap, height } of approaching)
      needed = Math.max(needed, height + ((visible - height) * 2 * gap) / reach);
    const unused = Math.max(0, track.offsetHeight - padding - needed);
    track.style.setProperty("--rail-space", String(unused) + "px");
  }
  const observer = new ResizeObserver(fit);
  observer.observe(track);
  for (const card of cards) observer.observe(card);
  track.addEventListener("scroll", fit);
  fit();
  return () => {
    track.removeEventListener("scroll", fit);
    observer.disconnect();
    track.style.removeProperty("--rail-space");
  };
}
