import { getDatabase } from "../../db/client";
import type { ShortcutResult } from "./shortcut-event";
import { shortcutDecision } from "./shortcut-consent.server";
import { activePeriod, record } from "./store.server";

export function startShortcutObservation(db = getDatabase()): string | null {
  try {
    const period = activePeriod("library", db);
    const decision = period && shortcutDecision(db, period);
    return typeof decision === "string" ? decision : null;
  } catch {
    console.error("Shortcut diagnostics unavailable. Check private storage.");
    return null;
  }
}

export function recordShortcutObservation(
  grant: string | null,
  result: ShortcutResult,
  db = getDatabase(),
) {
  if (!grant) return;
  return record("library", () => ({ ...result, kind: "shortcut" }), { shortcutGrant: grant }, db);
}
