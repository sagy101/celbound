import { useRef, useSyncExternalStore } from "react";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => {
    window.removeEventListener("hashchange", update);
  };
}
function current() {
  const hash = /^#anime-([1-9]\d*)$/.exec(window.location.hash);
  const id = Number(hash?.[1]);
  return Number.isSafeInteger(id) ? id : null;
}
export function previewHref(id: number) {
  return "#anime-" + String(id);
}
export function usePreview() {
  const id = useSyncExternalStore(subscribe, current, () => null);
  const opened = useRef<number | null>(null);
  function open(key: number) {
    opened.current = key;
    window.location.hash = previewHref(key);
  }
  // One open spread owns one history entry, even after browsing several stories.
  function turn(key: number) {
    if (opened.current === id) opened.current = key;
    window.location.replace(previewHref(key));
  }
  function close() {
    if (id === null) return;
    if (opened.current === id) window.history.back();
    else window.location.replace("#");
    opened.current = null;
  }
  return { id, open, close, turn };
}
