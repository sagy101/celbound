import { replayEvent } from "./replay-event.ts";
import { providerEvent } from "./provider-event.ts";
import { shortcutConsent, shortcutEvent } from "./shortcut-event.ts";
import { searchEvent } from "./search-event.ts";
import { streamingEvent } from "./streaming-event.ts";
import { z } from "zod";
import { scope, type Scope } from "./model.ts";
import { trackingEvent } from "./tracking-event.ts";
import { actionsEvent } from "./actions-event.ts";
import { exposureEvent } from "./exposure-event.ts";
import { rankingEvent } from "./ranking-event.ts";

const payload = z.union([
  trackingEvent,
  actionsEvent,
  exposureEvent,
  rankingEvent,
  shortcutConsent,
  shortcutEvent,
  searchEvent,
  streamingEvent,
  providerEvent,
  replayEvent,
]);
export type Payload = z.infer<typeof payload>;
// Aggregate checks never inspect action details. A sealed input review also omits
// observation types. Restrict both to scopes compatible with the available metadata.
export function acceptsScope({
  kind,
  scope,
  section,
  observation,
}: {
  kind: Payload["kind"];
  scope: Scope;
  section: string | null;
  observation: string | null;
}) {
  switch (kind) {
    case "replay":
    case "provider":
      return scope === "providers";
    case "search":
    case "streaming":
      return scope === "interactions";
    case "ranking":
      return scope === "seasonal";
    case "shortcut":
    case "shortcut-consent":
    case "tracking":
      return scope === "library";
    case "actions":
      return scope === "library" || scope === "seasonal";
    case "exposure": {
      const listing = section === "archive" ? "archive" : "seasonal";
      if (observation === null) return scope === listing || scope === "interactions";
      return ["published", "surfaced", "revealed", "revised", "dwell", "action"].includes(
        observation,
      )
        ? scope === listing
        : scope === "interactions";
    }
  }
}

export const researchEvent = z
  .strictObject({
    version: z.literal(1),
    id: z.uuid(),
    at: z.int().nonnegative(),
    interval: z.uuid(),
    scope,
    payload,
  })
  .refine(({ payload, scope }) => {
    if (payload.kind === "actions" && payload.action !== "dismiss" && scope !== "library")
      return false;
    return acceptsScope({
      kind: payload.kind,
      scope,
      section: payload.kind === "exposure" ? payload.section : null,
      observation: payload.kind === "exposure" ? payload.observation.type : null,
    });
  });
export type ResearchEvent = z.infer<typeof researchEvent>;

// Both the original MAL detail and its replay must belong to this provider interval.
export function checkRatingConsent({ payload, at }: ResearchEvent, since: number) {
  const outside = (observed: number) => observed < since || observed > at;
  if (
    (payload.kind === "provider" && payload.provider === "mal" && outside(payload.observedAt)) ||
    (payload.kind === "replay" &&
      payload.snapshot.candidates.some((c) => c.mal && outside(c.mal.at)))
  )
    throw Error("Rating outside consent");
}
