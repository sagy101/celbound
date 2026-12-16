import { destinations } from "../../ui/destinations";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";
import "./chapter-motion.css";

export const chapterIndex = (path: string) =>
  destinations.findIndex((destination) => destination.href === path);

// Move the page, never the rail, dialogs or a pending action's fixed controls.
const paper =
  ".appbar > div, #content > :not(.undo-toast, :has(.undo-toast, dialog[open], iframe))";

export function turnPage(from: string, to: string) {
  const previous = chapterIndex(from),
    next = chapterIndex(to);
  if (previous < 0 || next < 0 || previous === next || !canAnimate()) return;
  // Keep the shelf and its targets stationary on a completed route change.
  settle(".appbar > div", next > previous ? "12px" : "-12px", 175);
}

function stopTurn(element: Element) {
  for (const animation of element.getAnimations())
    if (animation.id === "chapter-cut") animation.cancel();
}

function settle(selector: string, distance: string, duration: number) {
  document.querySelectorAll(selector).forEach((element) => {
    stopTurn(element);
    const cut = element.animate([{ translate: distance }, { translate: "0px" }], {
      id: "chapter-cut",
      duration,
      easing: "cubic-bezier(.17,.9,.23,1)",
    });
    const release = observeMotion(() => {
      cut.cancel();
    });
    cut.onfinish = cut.oncancel = release;
  });
}

export function pullPage(distance: number, tab: number) {
  const issue = document.querySelector<HTMLElement>(".issue");
  const target = document.querySelectorAll<HTMLElement>(".mast nav a")[tab];
  if (!issue || !target) return;
  // Both motion settings mark the destination. Only a fresh pull needs
  // to stop the previous return, even when the sheet itself stays still.
  const previous = document.querySelector<HTMLElement>(".mast nav [data-approaching]");
  if (!previous) document.querySelectorAll(paper).forEach(stopTurn);
  // Measure before moving the sheet. Scrolling may leave only part of the header visible.
  const moving = canAnimate();
  const header = moving ? issue.querySelector(".appbar")?.getBoundingClientRect() : null;
  // Save Data can turn on mid-drag. Clear the moving sheet but keep the destination.
  if (!moving && issue.hasAttribute("data-pulling")) releasePage();
  else if (previous && previous !== target) {
    retract(previous);
  }
  target.dataset.approaching = distance < 0 ? "next" : "previous";
  if (moving) {
    target.style.setProperty("--header-bottom", String(header?.bottom ?? 0) + "px");
    // As the paper doubles back, its crease travels half the finger distance.
    // Remember which edge owns the fold while it settles after release.
    target.dataset.leaf = target.dataset.approaching;
    target.style.setProperty("--fold-width", String(Math.abs(distance) / 2) + "px");
    issue.dataset.pulling = "";
    issue.style.setProperty(
      "--page-offset",
      // Keep the heading inside the minimum 16px gutter throughout a long drag.
      String(12 * Math.tanh(distance / 75)) + "px",
    );
  }
}

export function releasePage() {
  const issue = document.querySelector<HTMLElement>(".issue[data-pulling]");
  const offset = issue?.style.removeProperty("--page-offset");
  if (offset && canAnimate()) settle(paper, offset, 110);
  issue?.removeAttribute("data-pulling");
  const target = document.querySelector<HTMLElement>(".mast nav [data-approaching]");
  if (target) retract(target);
}

// Keep the leaf present until the outgoing paper and illustration have cleared
// the page. A new pull can interrupt the return on the same tab.
function retract(tab: HTMLElement) {
  tab.removeAttribute("data-approaching");
  tab.style.removeProperty("--fold-width");
  if (!tab.hasAttribute("data-leaf")) return;
  if (!canAnimate() && !tab.hasAttribute("data-turn")) {
    tab.removeAttribute("data-leaf");
    return;
  }
  const folds = tab
    .getAnimations({ subtree: true })
    .filter(
      (animation) => animation instanceof CSSTransition && animation.transitionProperty === "width",
    );
  void Promise.allSettled(folds.map((fold) => fold.finished)).then(() => {
    if (!tab.matches("[data-approaching],[data-turn]")) tab.removeAttribute("data-leaf");
  });
}
