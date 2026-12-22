import { useCallback, useRef } from "react";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";

// The keyed sheet changes from Find to Cancel to a destination. Measure the
// departing sheet before removal, including a fold interrupted by another tap.
export function useTicketMotion() {
  const previous = useRef<{ height: number; focused: boolean }>(null);
  return useCallback((paper: HTMLDivElement | null) => {
    if (!paper) return;
    const from = previous.current;
    if (from?.focused) paper.querySelector<HTMLElement>("a,button")?.focus({ preventScroll: true });
    const fold =
      from && canAnimate() && paper.offsetHeight !== from.height
        ? paper.animate(
            [{ height: String(from.height) + "px" }, { height: String(paper.offsetHeight) + "px" }],
            { duration: 180, easing: "cubic-bezier(.16,1,.3,1)" },
          )
        : null;
    function finish() {
      fold?.cancel();
    }
    const stop = fold && observeMotion(finish);
    if (fold) paper.addEventListener("focusin", finish);
    return () => {
      previous.current = {
        height: paper.offsetHeight,
        focused: paper.contains(document.activeElement),
      };
      paper.removeEventListener("focusin", finish);
      stop?.();
      finish();
    };
  }, []);
}
