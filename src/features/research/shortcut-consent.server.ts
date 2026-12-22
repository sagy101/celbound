import type { getDatabase } from "../../db/client";
import { researchEvent } from "./events";

type DB = ReturnType<typeof getDatabase>;
interface Period {
  id: string;
  since: number;
}

// RC8 clears research on unknown control fields. Keep only the active decision
// next to the control. The event log retains changes through the period's expiry.
const prefix = "research/shortcut-decision/";
export function saveShortcutDecision(db: DB, period: string, marker?: string) {
  db.$client
    .prepare("INSERT OR REPLACE INTO kv(key,value) VALUES(?,?)")
    .run(prefix + period, marker ?? "off");
}
export function clearShortcutDecision(db: DB, active?: string) {
  db.$client
    .prepare("DELETE FROM kv WHERE key GLOB ? AND key IS NOT ?")
    .run(prefix + "*", active ? prefix + active : null);
}

// null means unreviewed, false an explicit decline. A fresh marker id for every
// grant invalidates pending requests even when two decisions share a millisecond.
export function shortcutDecision(db: DB, period: Period): string | false | null {
  const row = db.$client
    .prepare<[string], { value: string }>("SELECT value FROM kv WHERE key=?")
    .get(prefix + period.id);
  if (!row) return null;
  if (row.value === "off") return false;
  const marker = row.value;
  const event = db.$client
    .prepare<[string], { value: string }>("SELECT value FROM kv WHERE key=? AND json_valid(value)")
    .get("research/event/" + marker);
  if (!event) return null;
  const parsed = researchEvent.safeParse(JSON.parse(event.value));
  // Refuse duplicate fields whose interpretation can differ between SQLite and JSON.
  if (!parsed.success || JSON.stringify(parsed.data) !== event.value) return null;
  const { id, at, interval, payload } = parsed.data;
  if (
    id !== marker ||
    interval !== period.id ||
    at < period.since ||
    at > Date.now() ||
    payload.kind !== "shortcut-consent" ||
    !payload.enabled
  )
    return null;
  return row.value;
}
