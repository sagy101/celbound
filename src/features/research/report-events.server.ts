import { dirname } from "node:path";
import { getDatabase } from "../../db/client";
import { matchesBinding } from "./binding";
import { researchEvent, type ResearchEvent } from "./events";
import { researchControl } from "./model";
import { shortcutDecision } from "./shortcut-consent.server";

type ReportKind = Extract<
  ResearchEvent["payload"]["kind"],
  "tracking" | "exposure" | "actions" | "shortcut" | "ranking" | "streaming"
>;
const summaryKinds: ReportKind[] = ["tracking", "exposure", "actions", "shortcut"];

type DB = ReturnType<typeof getDatabase>;

function activeConsent(db: DB, now: number) {
  const row = db.$client
    .prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key='research/control' AND json_valid(value)",
    )
    .get();
  if (!row) return null;
  const control = researchControl.safeParse(JSON.parse(row.value)).data;
  if (
    !control ||
    JSON.stringify(control) !== row.value ||
    !matchesBinding(dirname(db.$client.name), control.binding)
  )
    return null;

  const period = control.intervals.find(
    (p) => p.until === null && p.since <= now && now < p.expiresAt,
  );
  if (!period) return null;
  return { revision: control.revision, period };
}

function checkedEvent(
  key: string,
  value: string,
  period: { id: string; since: number },
  now: number,
) {
  const event = researchEvent.safeParse(JSON.parse(value)).data;
  if (
    !event ||
    key !== "research/event/" + event.id ||
    event.interval !== period.id ||
    event.at < period.since ||
    event.at > now ||
    JSON.stringify(event) !== value
  ) {
    return null;
  }
  return event;
}

// Read one consistent snapshot. Never sweep the store, change settings or
// extend retention just because somebody opened a report.
export function readReportEvents(db = getDatabase(), kinds: ReportKind[] = summaryKinds) {
  return db.$client.transaction(() => {
    const now = Date.now();
    const active = activeConsent(db, now);
    if (!active) return null;
    const { period, revision } = active;
    const grant = kinds.includes("shortcut") && shortcutDecision(db, period);
    const enabled = grant
      ? [...kinds, "shortcut-consent"]
      : kinds.filter((kind) => kind !== "shortcut");
    const rows = db.$client
      .prepare<[string, string], { key: string; value: string | null }>(
        `SELECT key, CASE WHEN value ->> '$.payload.kind' IN (SELECT value FROM json_each(?))
         THEN value END AS value
       FROM kv WHERE key GLOB 'research/event/*' AND json_valid(value)
         AND value ->> '$.interval' = ? ORDER BY rowid`,
      )
      .iterate(JSON.stringify(enabled), period.id);

    const events: ResearchEvent[] = [];
    let count = 0,
      gaps = period.gaps;
    let grantedAt: number | null = null;
    for (const { key, value } of rows) {
      count++;
      if (!value) continue;
      const event = checkedEvent(key, value, period, now);
      if (!event) {
        gaps++;
        continue;
      }
      const { scope, payload } = event;
      if (scope !== "library" && scope !== "seasonal" && !period[scope]) continue;
      if ("section" in payload && payload.section === "archive" && !period.archive) continue;
      // Row order distinguishes a withdrawal and a new grant at exactly the same time.
      if (payload.kind === "shortcut-consent") {
        grantedAt = event.id === grant && payload.enabled ? event.at : null;
        continue;
      }
      if (payload.kind === "shortcut" && (grantedAt === null || event.at < grantedAt)) continue;
      events.push(event);
    }
    if (Date.now() >= period.expiresAt) return null;
    return {
      revision,
      since: period.since,
      expiresAt: period.expiresAt,
      members: period.members,
      gaps: gaps + Math.abs(count - period.count),
      events,
    };
  })();
}
