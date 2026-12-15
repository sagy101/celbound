function frontmost(sheet: HTMLDialogElement | null) {
  return sheet?.open && !sheet.querySelector("dialog[open]");
}

// Keep focus inside the controls when the artwork or player disappears.
export function restoreScreeningFocus(control: HTMLElement | null) {
  if (!control) return;
  const restore = () => {
    if (frontmost(control.closest("dialog")))
      control.closest(".screening")?.querySelector("button")?.focus({ preventScroll: true });
  };
  // A resize or motion preference change can hide Skip without unmounting it.
  const hidden = (event: FocusEvent) => {
    if (!event.relatedTarget && !control.checkVisibility()) restore();
  };
  control.addEventListener("blur", hidden);
  return () => {
    control.removeEventListener("blur", hidden);
    if (document.activeElement === control) restore();
  };
}

// The sticky header and nested service dialog can conceal a geometrically
// intersecting player. Check the actual reading area before attaching the iframe.
export function watchScreening(
  panel: HTMLElement,
  update: (state: "mounted" | "small" | "closed" | "stalled") => void,
) {
  const sheet = panel.closest("dialog");
  const header = sheet?.querySelector(".story-header");
  const screen = panel.querySelector(".screening-frame");
  if (!sheet || !header || !screen) return;

  const obscured = () => document.hidden || !frontmost(sheet);

  if (obscured()) {
    update("closed");
    return;
  }
  const toggle = panel.querySelector("button");
  toggle?.focus({ preventScroll: true });
  let aligned = 0;
  const position = () => {
    panel.scrollIntoView({ block: "center", behavior: "instant" });
    aligned = sheet.scrollTop;
  };
  position();

  // Pinch zoom and panning can crop the player without moving the sheet
  // or changing the layout viewport.
  const view = window.visualViewport;
  const fits = () => {
    const box = panel.getBoundingClientRect();
    const frame = screen.getBoundingClientRect();
    const bounds = sheet.getBoundingClientRect();
    const top = view?.offsetTop ?? 0;
    const left = view?.offsetLeft ?? 0;
    return (
      frame.width >= 200 &&
      frame.height >= 200 &&
      box.top >= Math.max(top, header.getBoundingClientRect().bottom) &&
      box.bottom <= Math.min(bounds.bottom, top + (view?.height ?? innerHeight)) &&
      box.left >= Math.max(left, bounds.left) &&
      box.right <= Math.min(bounds.right, left + (view?.width ?? innerWidth))
    );
  };
  if (!fits()) {
    update("small");
    return;
  }

  // Listen before the iframe mounts. Even an error page can fire load, so
  // the deadline checks for a missing response only.
  const deadline = window.setTimeout(() => {
    update("stalled");
  }, 12000);
  const cancelDeadline = () => {
    window.clearTimeout(deadline);
  };
  screen.addEventListener("load", cancelDeadline, true);
  update("mounted");
  const check = () => {
    // Ignore a resize from a frame that just closed, including on timeout.
    if (!screen.isConnected) return;
    if (obscured()) {
      update("closed");
      return;
    }
    // A queued scroll from opening can arrive after a late font swap or detail
    // response. Only correct a layout shift if the reader hasn't moved.
    if (fits()) return;
    if (sheet.scrollTop !== aligned) {
      update("closed");
      return;
    }
    position();
    if (!fits()) update("small");
  };
  const checkView = () => {
    // Never scroll the reader back against a pan.
    if (screen.isConnected && !fits()) update("closed");
  };
  // Forward can reopen a sibling settings dialog over a playing story.
  function cover(event: Event) {
    const dialog = event.target;
    if (
      dialog instanceof HTMLDialogElement &&
      dialog.open &&
      dialog !== sheet &&
      !dialog.contains(sheet)
    )
      update("closed");
  }
  document.addEventListener("toggle", cover, true);
  const dialogs = new MutationObserver(check);
  dialogs.observe(sheet, { subtree: true, attributes: true, attributeFilter: ["open"] });
  const resize = new ResizeObserver(check);
  resize.observe(sheet);
  resize.observe(header);
  resize.observe(panel);
  if (panel.parentElement) resize.observe(panel.parentElement);
  sheet.addEventListener("scroll", check);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("resize", check);
  view?.addEventListener("resize", checkView);
  view?.addEventListener("scroll", checkView);
  return () => {
    cancelDeadline();
    screen.removeEventListener("load", cancelDeadline, true);
    document.removeEventListener("toggle", cover, true);
    dialogs.disconnect();
    resize.disconnect();
    sheet.removeEventListener("scroll", check);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("resize", check);
    view?.removeEventListener("resize", checkView);
    view?.removeEventListener("scroll", checkView);
  };
}
