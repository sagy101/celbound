import type { MouseEvent } from "react";
import { generation } from "../research/visit";
import type { StreamingEvent } from "../research/streaming-event";
import type { Listings } from "./listings";

type Observation = StreamingEvent["observation"];
export type ReportDirectory = (grant: string, event: StreamingEvent) => Promise<void>;
export type DirectoryObserver = ReturnType<typeof directoryObserver>;

type Destination = Extract<Observation, { action: "link" }>["destination"];
export function deliberate(event: MouseEvent) {
  return event.isTrusted && !event.defaultPrevented && document.visibilityState === "visible";
}

// Keep one consent decision per open, including a refusal. A progress refresh,
// season change or retry must never enroll an already open directory.
export function directoryObserver(tmdbId: number, report: ReportDirectory) {
  const visit = generation;
  const opened = performance.now();
  const wall = Date.now();
  let requested = false;
  let grant: string | null = null;
  let delivery = Promise.resolve();
  function observe(observation: Observation) {
    const proof = grant;
    if (!proof) return;
    delivery = delivery
      .then(() => {
        if (visit === generation) return report(proof, { kind: "streaming", tmdbId, observation });
      })
      .catch(() => {
        console.warn("Could not record a directory interaction");
      });
  }
  return {
    tmdbId,
    link(event: MouseEvent, destination: Destination) {
      if (deliberate(event)) observe({ action: "link", destination });
    },
    request() {
      if (requested) return;
      requested = true;
      return (value: string | null, activeForMs: number) => {
        // A grant issued after a delayed click can belong to a newer period.
        // Compare durations across the entire round trip, including device sleep.
        const elapsed = Math.max(performance.now() - opened, Date.now() - wall);
        if (!(activeForMs > Math.ceil(elapsed))) return;
        grant = value;
        observe({ action: "open" });
      };
    },
    observe,
  };
}

export function availability(
  choice: Listings[string] | "failed" | undefined,
  services: number[],
  season?: number,
): Observation {
  const scope = season ? "season" : "series";
  if (!choice || choice === "failed")
    return {
      action: "listings",
      scope,
      outcome: choice === "failed" ? "error" : "unlisted",
      subscriptionMatch: null,
    };
  const offers = choice.offers.find((o) => o.label === "Subscription")?.providers;
  const subscriptionMatch =
    offers?.length && services.length ? offers.some((p) => services.includes(p.id)) : null;
  return { action: "listings", scope, outcome: "listed", subscriptionMatch };
}
