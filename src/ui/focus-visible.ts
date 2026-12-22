// History restores the document offset. Place focus only on an exposed target
// so a short screen or the bottom tabs cannot hide the keyboard indicator.
export function exposed(target: HTMLElement) {
  return exposedArea(target, target.getBoundingClientRect());
}

export function exposedArea(target: HTMLElement, bounds: DOMRect) {
  const { left, width, top, bottom } = bounds;
  if (top < 0 || bottom > innerHeight) return false;
  return [top + 1, bottom - 1].every((y) =>
    target.contains(document.elementFromPoint(left + width / 2, y)),
  );
}

// Preserve the row's position across a reflow, even if the router already scrolled.
export function restoreReadingPosition(target: HTMLElement, top: number, recenter = true) {
  target.focus({ preventScroll: true });
  window.scrollBy({ top: target.getBoundingClientRect().top - top, behavior: "instant" });
  if (recenter && !exposed(target)) target.scrollIntoView({ block: "center", behavior: "instant" });
}

// The router restores the offset before the first frame. While content is
// pending, only a later change in scroll position cancels the return.
export function cancelOnScrollAfterRestore(cancel: () => void) {
  let start: number;
  function moved() {
    if (window.scrollY !== start) cancel();
  }
  const frame = requestAnimationFrame(() => {
    start = window.scrollY;
    document.addEventListener("scroll", moved);
  });
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("scroll", moved);
  };
}

// A disappearing control can leave focus on the document even after the
// reader has moved on. Only listen while a keyboard return is outstanding.
export function cancelOnInput(
  cancel: () => void,
  rail?: Element | null,
  keepKey?: (event: KeyboardEvent) => boolean,
) {
  const controller = new AbortController();
  function stop() {
    controller.abort();
  }
  function interrupt(event: Event) {
    // Holding the activating key is still the original press.
    if (
      event instanceof KeyboardEvent &&
      ((event.key === "Enter" && event.repeat) || keepKey?.(event))
    )
      return;
    cancel();
    stop();
  }
  for (const type of ["pointerdown", "focusin", "keydown", "wheel"])
    document.addEventListener(type, interrupt, { capture: true, signal: controller.signal });
  rail?.addEventListener("scroll", interrupt, { signal: controller.signal });
  return stop;
}

export const fontRevealEvent = "celbound:font-reveal";

// A late heading can wrap and push the focused action beneath the tabs.
// Allow two pixels of layout rounding, but respect the reader's next move.
export function revealAfterFonts(target: HTMLElement) {
  if (document.fonts.status !== "loading") return;
  const top = window.scrollY;
  let waiting = true;
  const stop = cancelOnInput(() => {
    waiting = false;
  });
  void document.fonts.ready.then(() => {
    stop();
    if (!waiting || document.activeElement !== target || Math.abs(window.scrollY - top) > 2) return;
    target.scrollIntoView({ block: "nearest", behavior: "instant" });
    target.dispatchEvent(new Event(fontRevealEvent));
  });
}

// A receipt can cover a focused control even after native scrolling. Move
// only enough to clear the overlapping edge and the focus outline.
export function clearReceipt(control: HTMLElement) {
  const receipt = control.closest("main")?.querySelector(".undo-toast:has(> [role=group])");
  if (!receipt) return;
  const target = control.getBoundingClientRect();
  const box = receipt.getBoundingClientRect();
  if (target.right <= box.left || target.left >= box.right || target.top >= box.bottom) return;
  const overlap = target.bottom + 8 - box.top;
  if (overlap > 0) window.scrollBy({ top: Math.ceil(overlap), behavior: "instant" });
}
