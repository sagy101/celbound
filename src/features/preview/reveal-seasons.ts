import type { SyntheticEvent } from "react";

// Unfold enough of the insert to compare two seasons without scrolling past its toggle.
export function revealSeasons({ target, currentTarget: sheet }: SyntheticEvent<HTMLDialogElement>) {
  if (!(target instanceof HTMLDetailsElement) || !target.open) return;
  const paper = target.querySelector(".story-seasons .insert-copy");
  const pair = paper?.querySelector("dl > div:nth-child(2)");
  const header = sheet.querySelector(".story-header");
  if (!paper || !pair || !header) return;
  const hidden = pair.getBoundingClientRect().bottom - sheet.getBoundingClientRect().bottom;
  const room = target.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
  const distance = Math.min(Math.ceil(hidden), Math.floor(room));
  if (distance <= 0) return;

  // Follow the insert’s own transition. A separate smooth scroll can outlive a story turn.
  const start = sheet.scrollTop;
  let top = start;
  // The first frames can have identical geometry. Follow the size of the
  // expanding details element until the reader scrolls or the insert opens.
  const observer = new ResizeObserver(() => {
    if (!target.isConnected || !target.open || top !== sheet.scrollTop) {
      observer.disconnect();
      return;
    }
    const body = paper.getBoundingClientRect();
    const unfolded = Math.min(1, (target.getBoundingClientRect().bottom - body.top) / body.height);
    sheet.scrollTop = start + Math.round(distance * unfolded);
    top = sheet.scrollTop;
    if (unfolded >= 1) observer.disconnect();
  });
  observer.observe(target);
}
