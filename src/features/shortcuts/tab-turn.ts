import { canAnimate } from "../../ui/effects/motion-policy";
import { chapterIndex } from "./chapter-motion";

// Only a committed tab tap borrows the illustrated edge. Until the destination
// mounts, the reader can still use the old page or choose a different chapter.
export function tabTurn() {
  let pending: { tab: HTMLAnchorElement; from: DOMRect; forward: boolean } | undefined;
  let events: AbortController | undefined;
  function cancel() {
    pending = undefined;
    events?.abort();
    events = undefined;
  }
  function begin(tab: HTMLAnchorElement) {
    const current = document.querySelector<HTMLAnchorElement>('.mast nav a[aria-current="page"]');
    const from = current?.querySelector(".chapter-bookmark")?.getBoundingClientRect();
    // A reversal starts at the moving bookmark, before its previous trip ends.
    cancel();
    const motion = matchMedia("(max-width: 1023px) and (prefers-reduced-motion: no-preference)");
    if (!canAnimate() || !motion.matches || !current || !from || current === tab) return;
    pending = { tab, from, forward: chapterIndex(tab.pathname) > chapterIndex(current.pathname) };
    events = new AbortController();
    const options = { signal: events.signal, passive: true };
    for (const event of ["popstate", "resize", "blur", "visibilitychange", "wheel", "keydown"])
      window.addEventListener(event, cancel, options);
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (!(event.target instanceof Element && event.target.closest(".mast nav a"))) cancel();
      },
      options,
    );
    motion.addEventListener("change", cancel, options);
  }
  function arrive(path: string) {
    const request = pending;
    pending = undefined;
    if (!canAnimate()) {
      finishBookmark(document.querySelector(".mast nav .chapter-bookmark"));
      cancel();
      return;
    }
    if (!events || !request || document.querySelector("dialog[open], [data-approaching]")) {
      cancel();
      return;
    }
    const { tab, from, forward } = request;
    const mark = tab.querySelector(".chapter-bookmark");
    if (!mark || tab.pathname !== path) {
      cancel();
      return;
    }

    tab.dataset.turn = "";
    tab.dataset.leaf = forward ? "next" : "previous";
    tab.style.setProperty(
      "--header-bottom",
      String(document.querySelector(".appbar")?.getBoundingClientRect().bottom ?? 0) + "px",
    );
    finishBookmark(mark);
    const to = mark.getBoundingClientRect();
    const travel = mark.animate(
      [
        { translate: String(from.x - to.x) + "px " + String(from.y - to.y) + "px" },
        { translate: "0px" },
      ],
      { duration: 280, easing: "ease-in-out" },
    );
    const { signal } = events;
    travel.addEventListener("finish", cancel, { signal });
    travel.addEventListener("cancel", cancel, { signal });
    signal.addEventListener("abort", () => {
      travel.cancel();
      delete tab.dataset.turn;
      if (!tab.hasAttribute("data-approaching")) delete tab.dataset.leaf;
    });
  }
  return { begin, arrive, cancel };
}

// The normal bookmark arrival rotates the flag on the spot.
function finishBookmark(mark: Element | null) {
  for (const animation of mark?.getAnimations() ?? [])
    if (animation instanceof CSSAnimation && animation.animationName === "mark-chapter")
      animation.finish();
}
