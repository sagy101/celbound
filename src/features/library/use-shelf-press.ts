import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { useGestureCancel } from "../../ui/use-gesture-cancel";

function actionAt(target: EventTarget) {
  const control =
    target instanceof Element
      ? target.closest("a[href],button[data-watch],button[data-unwatch]")
      : null;
  return control
    ? {
        control,
        watch: control.getAttribute("data-watch"),
        unwatch: control.getAttribute("data-unwatch"),
      }
    : null;
}

type Press = ReturnType<typeof actionAt>;

// A background refresh can advance the episode without replacing the focused button.
function sameAction(before: Press, after: Press) {
  return (
    before?.control === after?.control &&
    before?.watch === after?.watch &&
    before?.unwatch === after?.unwatch
  );
}

export function useShelfPress() {
  const pointer = useRef<{ id: number; action: Press } | null>(null);
  const space = useRef<Press>(null);
  useGestureCancel(() => {
    pointer.current = null;
    space.current = null;
  });
  // A delayed touch click can land on the title that replaced a filtered row.
  function guard(event: MouseEvent<HTMLUListElement>) {
    if (!event.detail) return; // Keyboard, assistive input and the validated swipe action.
    const press = pointer.current;
    if (event.type === "click") pointer.current = null;
    const target = actionAt(event.target);
    if (!target && !press?.action) return;
    const click = event.nativeEvent;
    if (
      !press ||
      !sameAction(press.action, target) ||
      (click instanceof PointerEvent && click.pointerId !== press.id)
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  return {
    onPointerDownCapture(event: PointerEvent<HTMLUListElement>) {
      if (event.isPrimary)
        pointer.current = { id: event.pointerId, action: actionAt(event.target) };
    },
    onPointerCancelCapture(event: PointerEvent<HTMLUListElement>) {
      if (event.pointerId === pointer.current?.id) pointer.current = null;
    },
    onMouseDownCapture: guard,
    onClickCapture: guard,
    onKeyDownCapture(event: KeyboardEvent<HTMLUListElement>) {
      if (event.key === " " && !event.repeat) space.current = actionAt(event.target);
    },
    onKeyUpCapture(event: KeyboardEvent<HTMLUListElement>) {
      if (event.key !== " ") return;
      if (!sameAction(space.current, actionAt(event.target))) event.preventDefault();
      space.current = null;
    },
  };
}
