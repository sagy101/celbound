import { useLayoutEffect, useRef } from "react";

function unfold(dialog: HTMLDialogElement, trigger: HTMLElement, reverse = false) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = trigger.getBoundingClientRect();
  const to = dialog.getBoundingClientRect();
  const x = from.left + from.width / 2 - to.left - to.width / 2;
  const y = from.top + from.height / 2 - to.top - to.height / 2;
  return dialog.animate(
    [{ transform: `translate(${String(x)}px,${String(y)}px) scale(.12)` }, { transform: "none" }],
    { duration: 180, easing: "ease-out", direction: reverse ? "reverse" : "normal" },
  );
}

export function useFrame(trigger: HTMLElement, stop?: () => void) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  useLayoutEffect(() => {
    const sheet = dialog.current;
    if (!sheet) return;
    const parent = trigger.closest("dialog[open]");
    sheet.showModal();
    unfold(sheet, trigger);
    const back = () => {
      if (document.activeElement?.closest("dialog") === sheet) sheet.requestClose();
    };
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
      sheet.close();
      const target = trigger.isConnected
        ? trigger
        : parent?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
      target?.focus({ preventScroll: true });
    };
  }, [trigger]);
  function close(done: () => void) {
    const sheet = dialog.current;
    if (!sheet || closing.current) return;
    closing.current = true;
    stop?.();
    sheet.inert = true;
    const exit = unfold(sheet, trigger, true);
    if (exit) {
      const finish = () => {
        if (sheet.isConnected) done();
      };
      exit.onfinish = finish;
      exit.oncancel = finish;
    } else done();
  }
  return { dialog, close };
}
