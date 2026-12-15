import { deepEqual, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

export function useChapterResume(initialDate: string) {
  const router = useRouter();
  const [date, setDate] = useState(initialDate);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let queued = false;
    let timer = 0;
    let midnight = 0;
    let generation = 0;
    function clear() {
      queued = false;
      generation++;
      window.clearTimeout(timer);
      setNotice("");
    }
    // A sleeping tab can miss several midnights. Keep one clock for the
    // visible issue and use the same reconnect path as a foreground return.
    function scheduleMidnight() {
      window.clearTimeout(midnight);
      if (document.visibilityState !== "visible") return;
      const tomorrow = new Date();
      tomorrow.setUTCHours(24, 0, 0, 0);
      midnight = window.setTimeout(onVisibility, tomorrow.getTime() - Date.now());
    }
    function onVisibility() {
      scheduleMidnight();
      void resume();
    }
    async function resume() {
      clear();
      if (document.visibilityState !== "visible") return;
      if (!navigator.onLine || router.state.isLoading) {
        queued = true;
        return;
      }
      // Leave failed chapters on their explicit Retry path.
      if (router.state.matches.some((match) => match.status !== "success")) return;
      // The issue date belongs to the shell. Leave the Search draft and
      // any in-flight season lookup alone, even if the date has changed.
      setDate(new Date().toISOString().slice(0, 10));
      if (router.state.location.pathname === "/search") return;
      const current = generation;
      const before = router.state.matches.at(-1);
      timer = window.setTimeout(() => {
        setNotice("Checking for updates…");
      }, 350);
      try {
        await router.invalidate({ sync: true });
      } finally {
        if (current === generation) {
          window.clearTimeout(timer);
          setNotice("");
        }
      }
      const after = router.state.matches.at(-1);
      if (generation !== current || after?.status !== "success" || after.id !== before?.id) return;
      // The first home visit also updates a private visit marker. Only signal
      // changes the reader can see.
      const previous = before.loaderData;
      const data = after.loaderData;
      const visible =
        previous && "needsVisit" in previous && data && "needsVisit" in data
          ? { ...previous, needsVisit: data.needsVisit }
          : previous;
      // A changed fingerprint alone does not replace the displayed picks.
      const discover = previous && "revision" in previous && data && "revision" in data;
      if (discover) {
        if (deepEqual(previous.eligibility, data.eligibility)) return;
      } else if (deepEqual(visible, data)) return;
      setNotice(discover ? "Library updated" : "Issue updated");
      timer = window.setTimeout(clear, 2200);
    }
    function flush() {
      if (queued) void resume();
    }
    const settled = router.subscribe("onResolved", flush);
    const stop = router.subscribe("onBeforeLoad", ({ hrefChanged }) => {
      if (hrefChanged) clear();
    });
    scheduleMidnight();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", flush);
    return () => {
      stop();
      settled();
      queued = false;
      generation++;
      window.clearTimeout(timer);
      window.clearTimeout(midnight);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", flush);
    };
  }, [router]);
  return { notice, date };
}
