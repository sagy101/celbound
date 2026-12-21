import { useCallback, useEffect, useRef, useState } from "react";
import { readPreferences, savePreferences } from "./commands";
import { emptyPreferences, type Preferences } from "./preferences";
import { useDeviceCountry } from "./use-device-country";

export function useViewingPreferences(active: boolean) {
  const [preferences, setPreferences] = useState(emptyPreferences);
  const [status, setStatus] = useState<"pending" | "ready" | "error" | "stale">("pending");
  const [catalogConfigured, setCatalogConfigured] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { device, refreshDevice, closeDevice, detect, cancelLocation } = useDeviceCountry();
  const version = useRef(0);
  const revision = useRef(0);
  const apply = useCallback(
    (next: Preferences) => {
      if (next.revision < revision.current) return;
      if (next.revision > revision.current) cancelLocation();
      revision.current = next.revision;
      setPreferences(next);
    },
    [cancelLocation],
  );
  const reload = useCallback(async () => {
    const current = ++version.current;
    setRefreshing(true);
    try {
      const { catalog, ...next } = await readPreferences();
      if (version.current !== current) return;
      setCatalogConfigured(catalog === "tmdb-configured");
      apply(next);
      setStatus("ready");
    } catch {
      if (version.current === current)
        setStatus((s) => (s === "ready" || s === "stale" ? "stale" : "error"));
    } finally {
      if (version.current === current) setRefreshing(false);
    }
  }, [apply]);
  useEffect(() => {
    if (!active) return;
    function refresh() {
      if (document.visibilityState !== "visible") return;
      refreshDevice();
      if (navigator.onLine) void reload();
      else {
        setRefreshing(false);
        setStatus((s) => (s === "ready" || s === "stale" ? "stale" : "error"));
      }
    }
    function suspend() {
      version.current++;
      setRefreshing(true);
      closeDevice();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    refresh();
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
      suspend();
      // A fresh open must never briefly show offers for a previous device override.
      setStatus("pending");
    };
  }, [active, refreshDevice, reload, closeDevice]);
  async function save(values: Preferences) {
    cancelLocation();
    const result = await savePreferences(values);
    version.current++;
    setRefreshing(false);
    apply(result.preferences);
    setStatus("ready");
    return result.saved ? result.preferences.revision : null;
  }
  function locate() {
    return detect(async (canceled) => {
      // A different device may have overridden Automatic during the OS prompt.
      const latest = await readPreferences();
      if (latest.revision !== preferences.revision) {
        if (!canceled()) void reload();
        throw Error("Settings changed while locating");
      }
    });
  }
  return {
    preferences,
    deviceCountry: device.country,
    devicePending: device.status === "reading",
    // Private destinations need a fresh account read, independent of device location.
    shortcutsLoading: !active || status === "pending" || refreshing,
    catalogConfigured,
    save,
    locate,
    status,
    cancelLocation,
    retry: () => {
      if (status === "error") setStatus("pending");
      void reload();
    },
  };
}
