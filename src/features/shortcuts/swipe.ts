import { viewportZoomed } from "../../ui/viewport-zoom";
import { destinations } from "../../ui/destinations";
import { chapterIndex, pullPage, releasePage } from "./chapter-motion";

// Never preventDefault or capture the touch. Native scrolling and browser gestures have priority.
const reserved = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "label",
  "summary",
  "form",
  "dialog",
  "video",
  "audio",
  "iframe",
  "canvas",
  "[contenteditable]",
  "[draggable=true]",
  "[role=button]",
  "[role=slider]",
  "[role=tablist]",
  "[role=dialog]",
  "[role=link]",
  "[role=listbox]",
  "[role=menu]",
  "[role=combobox]",
  "[tabindex]:not([tabindex='-1'])",
  "[data-no-swipe]",
  ".episode-rail",
  ".key-visual",
  ".discover-art",
  ".undo-toast",
].join(",");

function available(target: Element) {
  if (!target.closest(".issue") || target.closest(reserved)) return false;
  for (
    let el: Element | null = target;
    el && !el.classList.contains("issue");
    el = el.parentElement
  ) {
    if (el.scrollWidth > el.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX))
      return false;
  }
  return true;
}

function blocked() {
  return (
    !!document.querySelector("dialog[open], [aria-modal=true]") ||
    document.getSelection()?.isCollapsed === false ||
    viewportZoomed() ||
    !window.matchMedia("(max-width: 1023px)").matches
  );
}

interface Drag {
  origin: Element;
  x: number;
  y: number;
  from: number;
  width: number;
  direction: number;
  id: number;
}

// History can advance while the previous chapter is still on screen.
function visibleChapter() {
  const tab = document.querySelector<HTMLAnchorElement>('.mast nav a[aria-current="page"]');
  return tab?.pathname === location.pathname ? chapterIndex(location.pathname) : -1;
}

function interrupted(drag: Drag) {
  return drag.width !== innerWidth || drag.from !== visibleChapter() || blocked();
}

export function enableSwipes(go: (path: string) => void) {
  let drag: Drag | null = null;
  // A removed surface cannot bubble touchend. The header can also survive a
  // keyboard chapter change or a dialog that opens and closes before lift.
  function checkOrigin() {
    if (drag && (!drag.origin.isConnected || interrupted(drag))) reset();
  }
  const watchOrigin = new MutationObserver(checkOrigin);

  function reset() {
    watchOrigin.disconnect();
    if (drag) releasePage();
    drag = null;
  }
  function begin(event: TouchEvent) {
    reset();
    const first = event.touches.item(0);
    if (
      event.defaultPrevented ||
      !first ||
      event.touches.length !== 1 ||
      blocked() ||
      !(event.target instanceof Element) ||
      !available(event.target)
    )
      return;
    const from = visibleChapter();
    if (from < 0 || first.clientX < 32 || first.clientX > innerWidth - 32) return;
    drag = {
      origin: event.target,
      x: first.clientX,
      y: first.clientY,
      from,
      width: innerWidth,
      direction: 0,
      id: first.identifier,
    };
    watchOrigin.observe(document, {
      childList: true,
      subtree: true,
      attributeFilter: ["aria-current", "aria-modal", "open"],
    });
  }
  function track(event: TouchEvent) {
    if (!drag) return;
    const finger = event.touches.item(0);
    if (
      event.defaultPrevented ||
      !finger ||
      event.touches.length !== 1 ||
      finger.identifier !== drag.id ||
      interrupted(drag)
    ) {
      reset();
      return;
    }
    const x = finger.clientX - drag.x,
      y = finger.clientY - drag.y;
    // Let a clear horizontal pull show its first millimetres without committing a route.
    const direction = -Math.sign(x);
    if (drag.direction === 0 && Math.hypot(x, y) < 10) {
      if (Math.abs(x) > 1.5 * Math.abs(y) && destinations[drag.from + direction])
        pullPage(x, drag.from + direction);
      else releasePage();
      return;
    }
    if (
      Math.abs(x) < 1.5 * Math.abs(y) ||
      (drag.direction !== 0 && direction !== drag.direction) ||
      !destinations[drag.from + direction]
    ) {
      reset();
      return;
    }
    drag.direction = direction;
    pullPage(x, drag.from + direction);
  }
  function end(event: TouchEvent) {
    const action = drag;
    reset();
    const finger = event.changedTouches.item(0);
    if (
      !action?.direction ||
      event.touches.length ||
      event.defaultPrevented ||
      finger?.identifier !== action.id ||
      interrupted(action)
    )
      return;
    const travel = (action.x - finger.clientX) * action.direction;
    const threshold = Math.min(110, Math.max(60, innerWidth * 0.19));
    const target = destinations[action.from + action.direction];
    if (target && travel >= threshold && travel > 1.5 * Math.abs(finger.clientY - action.y))
      go(target.href);
  }
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: true };
  document.addEventListener("touchstart", begin, options);
  document.addEventListener("touchmove", track, options);
  document.addEventListener("touchend", end, options);
  document.addEventListener("touchcancel", reset, options);
  document.addEventListener("visibilitychange", reset, options);
  window.addEventListener("resize", checkOrigin, options);
  window.addEventListener("blur", reset, options);
  window.addEventListener("popstate", reset, options);
  return () => {
    controller.abort();
    reset();
  };
}
