import {
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent,
} from "react";

function controlAt(target: EventTarget) {
  return target instanceof Element ? target.closest("button, label, a, summary") : null;
}

interface Press {
  control: Element;
  id: string;
}

// A touch can become a mouse press and click on a different control after a
// turn or scroll. Check the origin before either focus or activation moves.
export function useDialogPress() {
  const pointer = useRef<Press | null>(null);
  const space = useRef<Press | null>(null);

  function guard(event: MouseEvent<HTMLDialogElement>) {
    if (!event.detail) return; // Keyboard and programmatic activation.
    const target = controlAt(event.target);
    const press = pointer.current;
    if (!target && !press) return;
    if (press?.control.isConnected && press.control.id === press.id) {
      if (target === press.control) return;
      // A native label forwards its own click to the corresponding arrow.
      if (press.control instanceof HTMLLabelElement && press.control.control === target) return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    onTouchStartCapture({ target, currentTarget }: TouchEvent<HTMLDialogElement>) {
      // Back or Escape can remove the dialog while a finger is down. The
      // original target still receives touchend, even outside the document.
      const touch = new AbortController();
      function finish(event: Event) {
        touch.abort();
        if (event.type === "touchend" && !currentTarget.isConnected) event.preventDefault();
      }
      target.addEventListener("touchend", finish, { signal: touch.signal, passive: false });
      target.addEventListener("touchcancel", finish, { signal: touch.signal });
    },
    onPointerDownCapture({ target }: PointerEvent<HTMLDialogElement>) {
      const control = controlAt(target);
      pointer.current = control ? { control, id: control.id } : null;
    },
    onMouseDownCapture: guard,
    onClickCapture: guard,
    onKeyDownCapture(event: KeyboardEvent<HTMLDialogElement>) {
      if (event.key !== " " || event.repeat) return;
      const control = controlAt(event.target);
      space.current = control ? { control, id: control.id } : null;
    },
    onKeyUpCapture(event: KeyboardEvent<HTMLDialogElement>) {
      if (event.key !== " ") return;
      // A late dismissal can reuse an arrow for a different neighbor.
      const press = space.current;
      space.current = null;
      if (press && (press.control !== controlAt(event.target) || press.control.id !== press.id))
        event.preventDefault();
    },
  };
}
