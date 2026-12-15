import { useCallback, useEffect, useRef, useState } from "react";
import { readPreferences, savePreferences } from "./commands";
import { emptyPreferences, type Preferences } from "./preferences";
import {
  deviceCountryExpiry,
  readDeviceCountry,
  locateCountry,
  rememberDeviceCountry,
} from "./location";

export function useViewingPreferences(active: boolean) {
  const [preferences, setPreferences] = useState(emptyPreferences);
  const [status, setStatus] = useState<"pending" | "ready" | "error" | "stale">("pending");
  const [detected, setDetected] = useState<string | null>(null);
  const [catalogConfigured, setCatalogConfigured] = useState(false);
  const version = useRef(0);
  const locationRequest = useRef(0);
  const timer = useRef(0);
  const invalidate = useCallback(() => {
    version.current++;
    locationRequest.current++;
  }, []);
  const updateDevice = useCallback(function update() {
    window.clearTimeout(timer.current);
    const country = readDeviceCountry();
    setDetected(country);
    const remaining = deviceCountryExpiry() - Date.now();
    if (country) timer.current = window.setTimeout(update, Math.max(remaining, 1));
  }, []);
  const reload = useCallback(async () => {
    const current = ++version.current;
    try {
      const { catalog, ...next } = await readPreferences();
      if (version.current !== current) return;
      setCatalogConfigured(catalog === "tmdb-configured");
      setPreferences((previous) => (next.revision >= previous.revision ? next : previous));
      setStatus("ready");
    } catch {
      if (version.current === current)
        setStatus((s) => (s === "ready" || s === "stale" ? "stale" : "error"));
    }
  }, []);
  useEffect(() => {
    // A fresh open must never briefly show offers for a previous device override.
    if (!active) {
      setStatus("pending");
      return;
    }
    function refresh() {
      if (document.visibilityState !== "visible") return;
      updateDevice();
      if (navigator.onLine) void reload();
      else setStatus((s) => (s === "ready" || s === "stale" ? "stale" : "error"));
    }
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("storage", updateDevice);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("storage", updateDevice);
      document.removeEventListener("visibilitychange", refresh);
      window.clearTimeout(timer.current);
      invalidate();
    };
  }, [active, updateDevice, reload, invalidate]);
  async function save(values: Preferences) {
    const result = await savePreferences(values);
    invalidate();
    setPreferences((previous) =>
      result.preferences.revision >= previous.revision ? result.preferences : previous,
    );
    setStatus("ready");
    return result.saved ? result.preferences.revision : null;
  }
  async function locate() {
    const request = ++locationRequest.current;
    const code = await locateCountry();
    if (request !== locationRequest.current) throw Error("Location check canceled");
    // A different device may have overridden Automatic during the OS prompt.
    const latest = await readPreferences();
    if (request !== locationRequest.current || latest.revision !== preferences.revision) {
      if (request === locationRequest.current) void reload();
      throw Error("Settings changed while locating");
    }
    rememberDeviceCountry(code);
    updateDevice();
    return code;
  }
  return {
    preferences,
    deviceCountry: detected,
    catalogConfigured,
    save,
    locate,
    status,
    cancelLocation: useCallback(() => {
      locationRequest.current++;
    }, []),
    retry: () => {
      if (status === "error") setStatus("pending");
      void reload();
    },
  };
}
