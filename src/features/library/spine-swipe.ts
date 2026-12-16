import { atBrowserEdge } from "../../ui/swipe-geometry";
import { viewportZoomed } from "../../ui/viewport-zoom";

type Action = "watch" | "unwatch";
const threshold = 96;

function target(row: HTMLElement, action: Action) {
  const button = row.querySelector<HTMLButtonElement>(`:scope > button[data-${action}]`);
  const episode = button?.dataset[action];
  return button && episode && button.matches(":enabled") ? { button, episode } : null;
}

interface Drag {
  row: HTMLElement;
  link: HTMLAnchorElement;
  start: Touch;
  watch: ReturnType<typeof target>;
  unwatch: ReturnType<typeof target>;
  action?: Action;
  armed: boolean;
}

function blocked() {
  return (
    document.hidden ||
    document.getSelection()?.isCollapsed === false ||
    viewportZoomed() ||
    !!document.querySelector("dialog[open], [aria-modal=true]")
  );
}

function nested(node: Element, link: HTMLAnchorElement) {
  for (let el: Element | null = node; el && el !== link; el = el.parentElement) {
    if (
      el.matches(
        "button,input,select,textarea,summary,[contenteditable],[role=button],[tabindex],[data-no-swipe],[draggable=true]",
      )
    )
      return true;
    if (el.scrollWidth > el.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX))
      return true;
  }
  return false;
}

function currentButton(drag: Drag, action: Action, grid: HTMLUListElement) {
  const { row, link } = drag;
  const initial = drag[action];
  if (!initial || (drag.action && action !== drag.action)) return null;
  const { button, episode } = initial;
  if (
    button.dataset[action] !== episode ||
    button.matches(":disabled") ||
    button.parentElement !== row ||
    link.parentElement !== row ||
    row.parentElement !== grid ||
    !grid.isConnected ||
    !row.hasAttribute("data-spine")
  )
    return null;
  return button;
}

// The buttons own saving and Undo. A pull can only activate an action available at touch-down.
export function enableSpineSwipes(grid: HTMLUListElement) {
  let drag: Drag | null = null;
  let suppress: HTMLElement | null = null;

  function reset() {
    if (!drag) return;
    const { row } = drag;
    row.style.removeProperty("--spine-pull");
    delete row.dataset.pull;
    delete row.dataset.armed;
    drag = null;
  }

  function begin(event: TouchEvent) {
    reset();
    suppress = null;
    const node = event.target;
    const start = event.touches.item(0);
    if (
      !(node instanceof Element) ||
      !grid.contains(node) ||
      !start ||
      event.touches.length !== 1 ||
      event.defaultPrevented ||
      atBrowserEdge(start.clientX, innerWidth) ||
      blocked()
    )
      return;
    const link = node.closest<HTMLAnchorElement>("li[data-spine] > a");
    const row = link?.parentElement;
    if (!link || row?.parentElement !== grid || nested(node, link)) return;
    drag = {
      row,
      link,
      start,
      watch: target(row, "watch"),
      unwatch: target(row, "unwatch"),
      armed: false,
    };
  }

  function handle(event: TouchEvent) {
    if (!drag) return;
    const ending = event.type === "touchend";
    const fingers = ending ? event.changedTouches : event.touches;
    const finger = fingers.item(0);
    const { row, link, start } = drag;
    if (
      event.defaultPrevented ||
      finger?.identifier !== start.identifier ||
      fingers.length !== 1 ||
      (ending && event.touches.length) ||
      blocked()
    ) {
      reset();
      return;
    }

    const dx = finger.clientX - start.clientX,
      dy = finger.clientY - start.clientY;
    if (!ending && !drag.action && Math.hypot(dx, dy) < 10) return;
    if (Math.abs(dx) < 1.5 * Math.abs(dy) || !dx) {
      reset();
      return;
    }
    if (!ending) suppress = row;
    const action = dx > 0 ? "watch" : "unwatch";
    const button = currentButton(drag, action, grid);
    if (!button) {
      reset();
      return;
    }

    const armed = Math.abs(dx) >= threshold;
    if (ending) {
      const commit =
        armed &&
        drag.armed &&
        link.checkVisibility({ visibilityProperty: true }) &&
        !row.closest("[inert], [aria-hidden=true]");
      reset();
      if (commit) button.click();
      return;
    }
    // A native fling can swallow the next Undo tap. Claim only a live
    // horizontal episode action, leaving scrolling, edges and zoom alone.
    if (event.cancelable) event.preventDefault();
    drag.action = action;
    drag.armed = armed;
    // The label can grow with text size. Reveal its full width at the same gesture distance.
    row.style.setProperty("--spine-pull", String(dx / threshold));
    row.dataset.pull = action;
    row.toggleAttribute("data-armed", armed);
  }

  const controller = new AbortController();
  const options = { signal: controller.signal, passive: true };
  document.addEventListener("touchstart", begin, options);
  grid.addEventListener("touchmove", handle, { signal: controller.signal, passive: false });
  document.addEventListener("touchend", handle, options);
  document.addEventListener("touchcancel", reset, options);
  document.addEventListener("visibilitychange", reset, options);
  document.addEventListener("scroll", reset, { ...options, capture: true });
  window.addEventListener("blur", reset, options);
  window.addEventListener("popstate", reset, options);
  // A browser may follow a short drag with a compatibility click. Keep fresh taps and keys.
  grid.addEventListener(
    "pointerdown",
    () => {
      suppress = null;
    },
    options,
  );
  grid.addEventListener(
    "click",
    (event) => {
      if (event.detail && event.target instanceof Node && suppress?.contains(event.target)) {
        suppress = null;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { capture: true, signal: controller.signal },
  );
  return () => {
    controller.abort();
    reset();
  };
}
