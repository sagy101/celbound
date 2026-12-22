import { createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { getDatabase } from "../../db/client";
import type { Payload } from "./events";
import {
  feedbackSummary,
  type FeedbackDiagnostics,
  type FeedbackIncident,
  type FeedbackIssue,
} from "./feedback";
import { readReportEvents } from "./report-events.server";
import type { TrackingEvent } from "./tracking-event";

const kinds = {
  shortcut: ["shortcut"],
  listing: ["streaming"],
  progress: ["tracking"],
  recommendation: ["ranking", "exposure"],
} as const;

function markChange({ changes }: TrackingEvent) {
  const added = changes.some((c) => !c.before?.watched && c.after?.watched);
  const removed = changes.some((c) => c.before?.watched && !c.after?.watched);
  if (added) return removed ? "mixed" : "added";
  return removed ? "removed" : "unchanged";
}

function diagnostic(payload: Payload): FeedbackDiagnostics | null {
  switch (payload.kind) {
    case "shortcut": {
      if (payload.episode === undefined) return null;
      const { method, aliasTried, selectorTried, seriesConfirmed, episodeConfirmed, reason } =
        payload.evidence;
      return {
        kind: "shortcut",
        method,
        aliasTried,
        selectorTried,
        seriesConfirmed,
        episodeConfirmed,
        destination: payload.destination,
        reason,
      };
    }
    case "streaming": {
      if (payload.observation.action !== "listings") return null;
      const { scope, outcome, subscriptionMatch } = payload.observation;
      return { kind: "listing", scope, outcome, subscriptionMatch };
    }
    case "tracking":
      return { kind: "progress", operation: payload.gesture, marks: markChange(payload) };
    case "ranking": {
      const { ranking, served, attempt } = payload;
      const source = attempt?.source;
      const fallback =
        source === "pending" || source === "cooldown"
          ? source
          : ranking === "shorter" || ranking === "unavailable"
            ? ranking
            : null;
      return { kind: "recommendation", ranking, served, fallback };
    }
    case "exposure": {
      const observation = payload.observation;
      // A publication alone cannot establish that a card was shown.
      if (observation.type === "published") return null;
      const cards = "cards" in observation ? observation.cards : [observation];
      if (!cards.length) return null;
      return {
        kind: "recommendation",
        categorySupplement: cards.some((c) => c.categoryOnly),
        localFill: cards.some((c) => c.localFill),
      };
    }
    default:
      return null;
  }
}

export function feedbackIncidents(issue: FeedbackIssue, db = getDatabase()) {
  if (issue === "general") return [];
  const source = readReportEvents(db, [...kinds[issue]]);
  if (!source) return [];
  const choices = new Map<string, FeedbackIncident | null>();
  for (const event of source.events) {
    const diagnostics = diagnostic(event.payload);
    if (diagnostics?.kind !== issue) continue;
    const time = new Date(event.at).toISOString().slice(0, 19).replace("T", " ");
    const label = time + " UTC · " + feedbackSummary(diagnostics);
    // Do not guess whose incident this is, even when the reports would match.
    if (choices.has(label)) {
      choices.set(label, null);
      continue;
    }
    const token = createHmac("sha256", event.interval)
      .update(JSON.stringify([source.revision, event.id]))
      .digest("hex");
    choices.set(label, { label, token, diagnostics });
  }
  if (Date.now() >= source.expiresAt) return [];
  return [...choices.values()].filter((i) => i !== null).reverse();
}

export function stillAvailable(
  issue: FeedbackIssue,
  incident: FeedbackIncident,
  db = getDatabase(),
) {
  return feedbackIncidents(issue, db).some((i) => isDeepStrictEqual(i, incident));
}
