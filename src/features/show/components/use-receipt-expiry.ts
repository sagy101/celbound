import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export function useReceiptExpiry<T extends { kind: string; deadline?: number }>(
  row: RefObject<HTMLDivElement | null>,
  notice: T,
  target: string,
  dismiss: (target: string, notice: T) => void,
) {
  const [expiredReceipt, setExpiredReceipt] = useState<T | null>(null);
  const saved = notice.kind === "saved";
  const deadline = notice.kind === "saving" ? undefined : notice.deadline;
  const returnFocus = useRef(false);
  const expired = expiredReceipt === notice;

  const expire = useCallback(() => {
    returnFocus.current = !!row.current?.contains(document.activeElement);
    setExpiredReceipt(() => notice);
  }, [notice, row]);
  useLayoutEffect(() => {
    if (expired && returnFocus.current) {
      row.current
        ?.querySelector<HTMLButtonElement>(".compact-close")
        ?.focus({ preventScroll: true });
      returnFocus.current = false;
    }
  }, [expired, row]);
  useLayoutEffect(() => {
    if (deadline === undefined || expired) return;
    const delay = deadline - Date.now();
    const timer = window.setTimeout(expire, delay);
    return () => {
      window.clearTimeout(timer);
    };
  }, [deadline, expired, expire]);

  useEffect(() => {
    if (!saved) return;
    const stack = row.current?.parentElement;
    if (!stack) return;
    // Keep the choices still while someone is reading or moving between them.
    let timer: number | undefined;
    const pause = () => {
      window.clearTimeout(timer);
    };
    function resume() {
      pause();
      timer = window.setTimeout(() => {
        dismiss(target, notice);
      }, 5000);
    }
    if (!stack.contains(document.activeElement)) resume();
    stack.addEventListener("focusin", pause);
    stack.addEventListener("focusout", resume);
    return () => {
      pause();
      stack.removeEventListener("focusin", pause);
      stack.removeEventListener("focusout", resume);
    };
  }, [row, target, notice, saved, dismiss]);

  function available() {
    if (deadline === undefined || Date.now() < deadline) return true;
    // Timers can be throttled while the tab is in the background.
    expire();
    return false;
  }
  return { expired, available };
}
