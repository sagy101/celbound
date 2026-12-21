import { useRef, useLayoutEffect, type TouchEvent, type Touch } from "react";
import { canAnimate } from "../../ui/effects/motion-policy";
import { atBrowserEdge, commitsPageTurn } from "../../ui/swipe-geometry";
import { useGestureCancel } from "../../ui/use-gesture-cancel";
import { viewportZoomed } from "../../ui/viewport-zoom";

// Only the printed header turns a spread. Leave covers, browser edges,
// vertical scrolling and pinch zoom to their existing handlers.
export function useSpreadTurn(signature: string, turn: (step: number) => void) {
  const mast = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: Touch; direction: number } | null>(null);

  function reset() {
    drag.current = null;
    mast.current?.style.removeProperty("--pull");
  }
  useGestureCancel(reset);
  useLayoutEffect(reset, [signature]);
  useLayoutEffect(() => {
    function interrupt(e: globalThis.TouchEvent) {
      if (e.touches.length > 1) reset();
    }
    document.addEventListener("touchstart", interrupt, { capture: true, passive: true });
    return () => {
      document.removeEventListener("touchstart", interrupt, true);
    };
  }, []);

  function begin(e: TouchEvent) {
    reset();
    const start = e.touches.item(0);
    if (
      !start ||
      e.touches.length !== 1 ||
      atBrowserEdge(start.clientX, innerWidth) ||
      viewportZoomed() ||
      (e.target instanceof Element && e.target.closest("button"))
    )
      return;
    drag.current = { start, direction: 0 };
  }

  function move(e: TouchEvent) {
    const pull = drag.current;
    if (!pull) return;
    const finger = e.touches.item(0);
    if (
      finger?.identifier !== pull.start.identifier ||
      e.touches.length !== 1 ||
      viewportZoomed()
    ) {
      reset();
      return;
    }
    const dx = pull.start.clientX - finger.clientX;
    const dy = pull.start.clientY - finger.clientY;
    if (!pull.direction && Math.hypot(dx, dy) < 8) return;
    if (Math.abs(dx) < 1.5 * Math.abs(dy)) {
      reset();
      return;
    }
    pull.direction ||= Math.sign(dx);
    const travel = Math.min(110, Math.max(0, dx * pull.direction));
    if (canAnimate())
      mast.current?.style.setProperty("--pull", String(-pull.direction * travel) + "px");
  }

  function release(e: TouchEvent) {
    const pull = drag.current;
    reset();
    const finger = e.changedTouches.item(0);
    if (
      !pull?.direction ||
      finger?.identifier !== pull.start.identifier ||
      e.touches.length ||
      viewportZoomed()
    )
      return;
    const dx = (pull.start.clientX - finger.clientX) * pull.direction;
    const dy = pull.start.clientY - finger.clientY;
    if (commitsPageTurn(dx, dy, e.currentTarget.clientWidth)) turn(pull.direction);
  }

  return {
    ref: mast,
    onTouchStart: begin,
    onTouchMove: move,
    onTouchCancel: reset,
    onTouchEnd: release,
  };
}
