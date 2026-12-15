import { useCallback, useEffect, useRef, useState } from "react";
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
  const retry = useCallback(() => {
    setData(null);
    // Ignore an older reply even if it settles before effect cleanup.
    setAttempt(++latest.current);
  }, []);
  return { data, retry };
}

export function useCatalog<T>(load: () => Promise<T[]>) {
  const { data, retry } = useSettingsRead(load);
  return { data, retry, retryFocus: useRetryFocus(data === null) };
}
