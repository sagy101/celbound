import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { checkForUpdates, readServerVersion } from "./commands";
import { defaultChannel, isRelease, type UpdateChannel, type UpdateResult } from "./releases";

const day = 24 * 60 * 60 * 1000;
const prefix = "celbound:updates:";
type Preference = "channel" | "daily" | "dismissal";
function subscribe(change: () => void) {
  window.addEventListener("storage", change);
  window.addEventListener(prefix, change);
  return () => {
    window.removeEventListener("storage", change);
    window.removeEventListener(prefix, change);
  };
}

function usePreference(name: Preference) {
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return window.localStorage.getItem(prefix + name);
      } catch (error) {
        if (error instanceof DOMException) return null;
        throw error;
      }
    },
    () => null,
  );
}

function useDismissal(tag: string | undefined) {
  const dismissal = usePreference("dismissal");
  const [dismissedTag, until] = dismissal?.split(":") ?? [];
  const skipped = until === "skip";
  const expires = Number(until);
  // Wake an open tab when today's reminder expires, even with daily checks off.
  const beforeExpiry = useSyncExternalStore(
    (notify) => {
      if (!Number.isFinite(expires) || expires <= Date.now()) return () => undefined;
      const timer = window.setTimeout(notify, expires - Date.now());
      return () => {
        window.clearTimeout(timer);
      };
    },
    () => Date.now() < expires,
    () => false,
  );
  if (!tag || tag !== dismissedTag) return null;
  if (skipped) return "Skipped";
  return beforeExpiry ? "Deferred" : null;
}

interface Check {
  channel: UpdateChannel;
  result: UpdateResult | "checking" | "failed";
}
function useCheck(channel: UpdateChannel, daily: boolean) {
  const [check, setCheck] = useState<Check>();
  const latest = useRef(0);
  const run = useCallback(
    async (mode: "manual" | "daily") => {
      const request = ++latest.current;
      if (mode === "manual") setCheck({ channel, result: "checking" });
      try {
        const result = await checkForUpdates({ data: { mode, channel } });
        if (latest.current === request) setCheck({ channel, result });
      } catch {
        // A deployment can change the server function ID. The health route is stable.
        const current = await readServerVersion().catch(() => null);
        if (latest.current === request) {
          setCheck({
            channel,
            result: current ? { current, status: "unavailable", release: null } : "failed",
          });
        }
      }
    },
    [channel],
  );
  useEffect(() => {
    if (!daily) return;
    // The server shares a single daily response across tabs and devices.
    let stopped = false;
    let timer: number | undefined;
    async function checkDaily() {
      await run("daily");
      if (!stopped) timer = window.setTimeout(() => void checkDaily(), day);
    }
    void checkDaily();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [daily, run]);
  return {
    checkNow: () => void run("manual"),
    status: check?.channel === channel ? check.result : null,
  };
}

export function useUpdates(version: string, active: boolean) {
  const [saveError, setSaveError] = useState(false);
  const preference = usePreference("channel");
  const channel =
    preference === "rc" || preference === "stable" ? preference : defaultChannel(version);
  const daily = usePreference("daily") === "on";
  const { checkNow, status } = useCheck(channel, active && daily && isRelease(version));
  const result = typeof status === "object" ? status : null;
  const release = result?.current === version ? result.release : null;
  const dismissed = useDismissal(release?.tag);
  function save(key: Preference, value: string) {
    try {
      window.localStorage.setItem(prefix + key, value);
      window.dispatchEvent(new Event(prefix));
      setSaveError(false);
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setSaveError(true);
    }
  }
  return {
    channel,
    daily,
    save,
    saveError,
    checkNow,
    release,
    dismissed,
    current: result?.current,
    status: typeof status === "object" ? status?.status : status,
    dismiss: (choice: "skip" | "later" | "show") => {
      if (!release) return;
      const until = choice === "later" ? String(Date.now() + day) : choice;
      save("dismissal", choice === "show" ? "" : release.tag + ":" + until);
    },
  };
}
