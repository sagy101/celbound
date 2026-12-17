import { useRef, type ButtonHTMLAttributes } from "react";

function hiddenCard(button: HTMLButtonElement) {
  const card = button.closest<HTMLElement>(".stock-card");
  const rail = card?.parentElement?.getBoundingClientRect();
  if (!rail) return null;
  const box = button.getBoundingClientRect();
  return box.right <= rail.left || box.left >= rail.right ? card : null;
}

// A refresh can reuse the same focused button for a new episode or correction.
export function useEpisodeActivation(
  target: string,
  activate: (button: HTMLButtonElement) => void,
): ButtonHTMLAttributes<HTMLButtonElement> {
  const pointer = useRef<{ id: number; target: string; x: number; y: number } | null>(null);
  const space = useRef<string | null>(null);
  return {
    onPointerDown(event) {
      if (event.isPrimary)
        pointer.current = { id: event.pointerId, target, x: event.clientX, y: event.clientY };
    },
    onPointerCancel(event) {
      if (event.pointerId === pointer.current?.id) pointer.current = null;
    },
    onPointerMove(event) {
      const held = pointer.current;
      // Mouse drags within a long button can still dispatch a click.
      if (
        held?.id === event.pointerId &&
        Math.hypot(held.x - event.clientX, held.y - event.clientY) > 8
      )
        pointer.current = null;
    },
    onKeyDown(event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      // After a swipe, reveal the focused show before activating it.
      const hidden = hiddenCard(event.currentTarget);
      if (hidden) {
        event.preventDefault();
        space.current = null;
        if (!event.repeat)
          hidden.parentElement?.scrollTo({ left: hidden.offsetLeft, behavior: "instant" });
        return;
      }
      if (event.key === " " && !event.repeat) space.current = target;
      if (event.key === "Enter" && event.repeat) event.preventDefault();
    },
    onKeyUp(event) {
      if (event.key !== " ") return;
      if (space.current !== target || hiddenCard(event.currentTarget)) event.preventDefault();
      space.current = null;
    },
    onClick(event) {
      // A touchscreen laptop can have a primary mouse and touch at once.
      const click = event.nativeEvent;
      if (
        event.detail &&
        (pointer.current?.target !== target ||
          (click instanceof PointerEvent && click.pointerId !== pointer.current.id))
      ) {
        event.stopPropagation();
        return;
      }
      pointer.current = null;
      activate(event.currentTarget);
    },
  };
}
