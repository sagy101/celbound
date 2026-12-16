import { useCallback, useEffect, useRef, useState } from "react";
import { onResearchChange } from "../research/visit";
import { useRetryFocus } from "./use-retry-focus";

const names = new Intl.DisplayNames(["en"], { type: "region" });
export function countryName(code: string) {
  return names.of(code) ?? code;
}

// Changing the region or reopening the disclosure starts a fresh read.
export function useSettingsRead<T extends object>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null | false>(null);
  const latest = useRef(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then(
      (items) => {
        if (active && attempt === latest.current) setData(items);
      },
      () => {
        if (active && attempt === latest.current) setData(false);
      },
    );
    return () => {
      active = false;
    };
  }, [load, attempt]);
  // Background checks keep the mounted controls and any unsaved choices.
  const refresh = useCallback(() => {
    setAttempt(++latest.current);
  }, []);
  const retry = useCallback(() => {
    setData(null);
    refresh();
  }, [refresh]);
  function replace(value: T | false) {
    // A later save takes precedence over an outstanding background read.
    latest.current++;
    setData(value);
  }
  return { data, retry, refresh, replace };
}

export function usePrivacyRefresh(retry: () => void, paused = false) {
  const deferred = useRef(false);
  useEffect(() => {
    function check() {
      if (!paused && document.visibilityState === "visible" && navigator.onLine) retry();
    }
    // A confirmation keeps its original revision until Cancel or the guarded save.
    const unsubscribe = onResearchChange(() => {
      if (paused) deferred.current = true;
      else check();
    });
    if (!paused && deferred.current) {
      deferred.current = false;
      check();
    }
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      unsubscribe();
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [retry, paused]);
}

export function useCatalog<T>(load: () => Promise<T[]>) {
  const { data, retry } = useSettingsRead(load);
  return { data, retry, retryFocus: useRetryFocus(data === null) };
}
