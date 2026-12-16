import type { RegisteredRouter } from "@tanstack/react-router";
import { viewportZoomed } from "../../ui/viewport-zoom";
import { cancelOnInput, cancelOnScrollAfterRestore, exposed } from "../../ui/focus-visible";

export function focusArrival(path: string, departure: Element | null) {
  if (document.hidden || document.querySelector("dialog[open]")) return;
  const focused = document.activeElement;
  // Back can restore the old results offset after Search focused its field.
  if (
    path === "/search" &&
    focused instanceof HTMLInputElement &&
    focused.matches(".search-field input")
  ) {
    if (!exposed(focused)) focused.scrollIntoView({ block: "center", behavior: "instant" });
    return;
  }
  const staleTab = focused === departure && focused?.matches(".mast nav a:not([aria-current])");
  if (path.startsWith("/show/") && (focused === document.body || staleTab)) {
    let heading = Array.from(document.querySelectorAll<HTMLElement>(".show-title h2, .appbar h1"))
      .reverse()
      .find(exposed);
    // A restored guide can be far below both titles. Leave the persistent rail
    // for a visible, non-actionable heading so Back can return to the shelf.
    if (!heading) {
      heading = Array.from(
        document.querySelectorAll<HTMLElement>(".show-guide :is(h2, h3, h4), .show-settings h2"),
      ).find(exposed);
      if (heading) heading.tabIndex = -1;
    }
    heading?.focus({ preventScroll: true });
    return;
  }
  if (staleTab) focusSelectedTab();
}

function focusSelectedTab() {
  const tab = document.querySelector<HTMLElement>('.mast nav a[aria-current="page"]');
  tab?.focus({ preventScroll: true });
  if (viewportZoomed())
    tab?.scrollIntoView({ behavior: "instant", block: "nearest", inline: "nearest" });
  const rail = tab?.closest(".mast");
  if (!tab || !rail || rail.scrollHeight <= rail.clientHeight) return;
  const { top, bottom } = tab.getBoundingClientRect();
  const bounds = rail.getBoundingClientRect();
  if (top < bounds.top || bottom > bounds.bottom)
    rail.scrollBy({
      top: top < bounds.top ? top - bounds.top : bottom - bounds.bottom,
      behavior: "instant",
    });
}

// The Home receipt outlives its queue. Its keyboard control disappears in Library
// before either Back or the save can finish. Wait for both, in either order.
export function focusAfterLibraryUndo(
  router: RegisteredRouter,
  entry: string | undefined,
  result: Promise<{ restored: number }>,
) {
  if (
    !entry ||
    router.history.location.pathname !== "/library" ||
    !document.activeElement?.closest(".undo-toast")
  )
    return;
  let arrived = false;
  let restored = false;
  let frame = 0;
  let stopScroll: (() => void) | undefined;
  let stopRender: (() => void) | undefined;
  function stop() {
    arrived = false;
    cancelAnimationFrame(frame);
    stopInput();
    document.removeEventListener("visibilitychange", stop);
    stopHistory();
    stopRender?.();
    stopScroll?.();
  }
  function resume() {
    if (!arrived || !restored || frame) return;
    frame = requestAnimationFrame(() => {
      stop();
      if (
        document.activeElement === document.body &&
        !document.hidden &&
        !document.querySelector("dialog[open]")
      )
        focusSelectedTab();
    });
  }
  // A keyboard Back chord belongs to this return, including its leading modifier.
  const stopInput = cancelOnInput(
    stop,
    null,
    ({ key, altKey, metaKey }) =>
      key === "Alt" ||
      key === "Meta" ||
      key === "BrowserBack" ||
      (altKey && key === "ArrowLeft") ||
      (metaKey && key === "["),
  );
  document.addEventListener("visibilitychange", stop);
  const stopHistory = router.history.subscribe(({ action, location }) => {
    if (action.type !== "BACK" || location.state.__TSR_key !== entry || location.hash) {
      stop();
      return;
    }
    stopRender = router.subscribe("onRendered", ({ toLocation }) => {
      if (toLocation.state.__TSR_key !== entry || toLocation.pathname !== "/") return;
      stopRender?.();
      arrived = true;
      if (!restored) stopScroll = cancelOnScrollAfterRestore(stop);
      resume();
    });
  });
  void result.then((outcome) => {
    restored = outcome.restored > 0;
    if (restored) resume();
    else stop();
  }, stop);
}
