import { getDatabase } from "../../db/client";
import { contributionCutoff, contributionSummary } from "./contribution-summary";
import { readReportEvents } from "./report-events.server";

export function contributionPreview(db = getDatabase()) {
  const active = readReportEvents(db);
  if (!active) return "inactive";
  const { revision, events, since, members, expiresAt, gaps } = active;
  if (gaps || !members) return "incomplete";
  if (Date.now() < contributionCutoff(since)) return "early";
  const summary = contributionSummary(events, since, members);
  if (Date.now() >= expiresAt) return "inactive";
  if (!summary) return "too-few";
  return { revision, json: JSON.stringify(summary, null, 2) };
}

export function reviewedContribution(
  reviewed: { revision: number; json: string },
  db = getDatabase(),
) {
  const current = contributionPreview(db);
  if (
    typeof current === "string" ||
    current.revision !== reviewed.revision ||
    current.json !== reviewed.json
  )
    return null;
  return current.json;
}
