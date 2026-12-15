import { useEffectEvent, useLayoutEffect } from "react";

// Leaving the page can interrupt a gesture without delivering pointercancel or touchcancel.
export function useGestureCancel(reset: () => void) {
  const cancel = useEffectEvent(reset);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const interrupt = () => {
      cancel();
    };
    window.addEventListener("blur", interrupt, options);
    window.addEventListener("pagehide", interrupt, options);
    document.addEventListener("visibilitychange", interrupt, options);
    return () => {
      controller.abort();
    };
  }, []);
}
