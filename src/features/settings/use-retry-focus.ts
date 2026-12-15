import { useCallback, useLayoutEffect, useRef } from "react";

// The retry button can disappear before its field is available. Remember only
// the affected picker and leave deliberate focus changes alone.
export function useRetryFocus(loading: boolean) {
  const retry = useRef<HTMLButtonElement | null>(null);
  const picker = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const scope = picker.current;
    if (!scope || loading) return;
    picker.current = null;
    if (document.activeElement !== document.body || !scope.isConnected) return;
    const field = scope.querySelector<HTMLElement>("select, input");
    (retry.current ?? field ?? scope.querySelector("button"))?.focus();
  });
  return useCallback((button: HTMLButtonElement | null) => {
    retry.current = button;
    if (!button) return;
    return () => {
      retry.current = null;
      if (document.activeElement === button) picker.current = button.parentElement;
    };
  }, []);
}
