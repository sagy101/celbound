import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { deferred } from "../../lib/deferred";
import type { Resolution, Shortcut, ShortcutTarget } from "../../lib/shortcut";
import { useViewing } from "../settings/viewing";

export type TicketResult = "pending" | "failed" | Resolution;
const directSearch: Resolution = { kind: "search", links: [] };

// Each open directory owns its queue. Rechecking progress on foreground can
// remount the tickets without losing the answers for that same target.
export class TicketVisit {
  readonly results = new Map<string, TicketResult>();
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  async run(task: () => Promise<void>) {
    if (this.running < 3) this.running++;
    else await new Promise<void>((resume) => this.waiting.push(resume));
    try {
      await task();
    } finally {
      const resume = this.waiting.shift();
      if (resume) resume();
      else this.running--;
    }
  }
}

export function ticketKey(
  service: Shortcut,
  goal: ShortcutTarget,
  automatic: boolean,
  shortcutRevision: number | undefined,
) {
  return JSON.stringify([
    shortcutRevision,
    service.id,
    service.origin,
    service.search,
    service.mode,
    goal,
    automatic,
  ]);
}

// Include the lazy import in the deadline. The server has its own 15s limit,
// but an interrupted network request may never reach it or acknowledge abort.
async function boundedLookup(
  controller: AbortController,
  lookup: (signal: AbortSignal) => Promise<Resolution>,
): Promise<TicketResult> {
  const { signal } = controller;
  const timer = window.setTimeout(() => {
    controller.abort();
  }, 18_000);
  const stopped = deferred<"failed">();
  function fail() {
    stopped.resolve("failed");
  }
  signal.addEventListener("abort", fail);
  try {
    return await Promise.race([lookup(signal), stopped.promise]);
  } catch {
    return "failed";
  } finally {
    signal.removeEventListener("abort", fail);
    window.clearTimeout(timer);
  }
}

export function useTicketSearch(
  service: Shortcut,
  goal: ShortcutTarget,
  active: boolean,
  visit: TicketVisit,
) {
  const { autoLookup, shortcutRevision } = useViewing();
  const automatic = autoLookup !== false;
  const eligible = !!service.search || !!goal.episode;
  const key = ticketKey(service, goal, automatic, shortcutRevision);
  const [result, update] = useState<TicketResult | undefined>(
    () => visit.results.get(key) ?? (!eligible ? directSearch : automatic ? "pending" : undefined),
  );
  const request = useRef<AbortController | null>(null);

  function settle(value: TicketResult) {
    visit.results.set(key, value);
    update(value);
  }
  function stop() {
    request.current?.abort();
    request.current = null;
  }
  function cancel() {
    stop();
    settle(directSearch);
  }
  async function find() {
    if (!active || document.hidden || !eligible || request.current || visit.results.has(key))
      return;
    const controller = new AbortController();
    request.current = controller;
    update("pending");
    await visit.run(async () => {
      if (controller.signal.aborted || document.hidden) return;
      const result = await boundedLookup(controller, async (signal) => {
        const { findEpisode } = await import("./commands");
        signal.throwIfAborted();
        return findEpisode(service.id, goal, signal, service, automatic);
      });
      if (request.current !== controller) return;
      request.current = null;
      settle(result);
    });
  }
  // Suspend immediately, but defer the restart to React so foreground
  // settings and episode checks can withdraw the old target first.
  const [visible, setVisible] = useState(() => !document.hidden);
  useLayoutEffect(() => {
    function visibility() {
      if (document.hidden && request.current) {
        stop();
        if (!automatic) update(undefined);
      }
      setVisible(!document.hidden);
    }
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      stop();
    };
  }, [active, automatic, key, visit]);
  const begin = useEffectEvent(() => {
    void find();
  });
  useLayoutEffect(() => {
    if (active && automatic && visible && eligible) begin();
  }, [active, automatic, visible, eligible, key, visit]);
  return { result, find, cancel };
}
