import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { openDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { emptyPreferences, preferencesSchema } from "./preferences";
import { getPreferences, shortcutStatus, setPreferences } from "./preferences.server";

function devices() {
  const dir = mkdtempSync(join(tmpdir(), "celbound-preferences-"));
  const phone = openDatabase(dir);
  const desktop = openDatabase(dir);
  onTestFinished(() => {
    phone.$client.close();
    desktop.$client.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { phone, desktop };
}

const manual = { country: "JP", services: [19, 3], revision: 0 };

it("shares only manual choices and preserves subscriptions when returning to Automatic", () => {
  const { phone, desktop } = devices();
  expect(getPreferences(phone)).toEqual(emptyPreferences);
  expect(phone.select().from(kv).all()).toEqual([]);
  const first = { ...manual, revision: 1 };
  expect(setPreferences(manual, phone)).toEqual({ saved: true, preferences: first });
  expect(getPreferences(desktop)).toEqual(first);
  setPreferences({ ...first, country: null }, desktop);
  const automatic = { ...first, country: null, revision: 2 };
  expect(getPreferences(phone)).toEqual(automatic);
  const rows = phone.select().from(kv).all();
  expect(rows.map((row) => preferencesSchema.parse(JSON.parse(row.value)))).toEqual([automatic]);
});

it("returns the winner on conflicting edits, retries and stale writes after clearing", () => {
  const { phone, desktop } = devices();
  const other = { ...getPreferences(desktop), country: "FR" };
  const { preferences } = setPreferences(manual, phone);
  expect(setPreferences(other, desktop)).toEqual({ saved: false, preferences });
  expect(setPreferences(manual, phone)).toEqual({ saved: false, preferences });
  const cleared = { ...emptyPreferences, revision: 2 };
  expect(setPreferences({ ...preferences, country: null, services: [] }, desktop)).toEqual({
    saved: true,
    preferences: cleared,
  });
  expect(setPreferences({ ...preferences, country: "FR" }, phone)).toEqual({
    saved: false,
    preferences: cleared,
  });
  expect(getPreferences(desktop)).toEqual(cleared);
});

it("keeps the previous revision on failure so the same edit can be retried", () => {
  const { phone, desktop } = devices();
  const { preferences } = setPreferences(manual, phone);
  phone.$client.exec(
    "CREATE TRIGGER fail BEFORE UPDATE ON kv BEGIN SELECT RAISE(ABORT,'busy'); END",
  );
  const edit = { ...preferences, services: [] };
  expect(() => setPreferences(edit, desktop)).toThrow();
  expect(getPreferences(phone)).toEqual(preferences);
  phone.$client.exec("DROP TRIGGER fail");
  expect(setPreferences(edit, desktop).saved).toBe(true);
  expect(getPreferences(phone)).toEqual({ ...edit, revision: 2 });
});

it("refuses to overwrite an unreadable revision as if it were a first visit", () => {
  const { phone, desktop } = devices();
  setPreferences(manual, phone);
  phone
    .update(kv)
    .set({ value: JSON.stringify(emptyPreferences) })
    .run();
  expect(() => getPreferences(desktop)).toThrow();
  expect(() => setPreferences(manual, phone)).toThrow();
});

const ticket = {
  id: "b5f183af-d37c-424e-96c7-fd39e5ebfa84",
  name: "Paper Airship",
  origin: "https://airship.example",
  mode: "episode",
} as const;

it("shares private shortcuts without changing the stored regional settings format", () => {
  const { phone, desktop } = devices();
  expect(shortcutStatus(desktop)).toEqual({ hasShortcuts: false, shortcutRevision: 0 });
  setPreferences(manual, phone);
  expect(shortcutStatus(desktop)).toEqual({ hasShortcuts: false, shortcutRevision: 1 });
  const saved = { ...manual, revision: 2, shortcuts: [ticket] };
  setPreferences({ ...saved, revision: 1 }, desktop);
  expect(getPreferences(phone)).toEqual(saved);
  expect(shortcutStatus(phone)).toEqual({ hasShortcuts: true, shortcutRevision: 2 });
  const rows = phone.select().from(kv).all();
  expect(rows.find((r) => r.key === "settings.viewing")?.value).toBe(
    JSON.stringify({ ...manual, revision: 2 }),
  );

  // Existing clients know only the region and subscriptions. Omission preserves shortcuts.
  const region = { country: "FR", services: [], revision: 2 };
  setPreferences(region, phone);
  const winner = { ...region, shortcuts: [ticket], revision: 3 };
  expect(setPreferences({ ...saved, shortcuts: [] }, desktop)).toEqual({
    saved: false,
    preferences: winner,
  });
  expect(getPreferences(desktop)).toEqual(winner);
  const clear = { ...winner, shortcuts: [] };
  setPreferences(clear, desktop);
  expect(getPreferences(phone).shortcuts ?? []).toEqual([]);
  expect(shortcutStatus(phone)).toEqual({ hasShortcuts: false, shortcutRevision: 4 });
  expect(
    phone
      .select()
      .from(kv)
      .all()
      .map((row) => row.key),
  ).toEqual(["settings.viewing"]);
});

it("rolls back the entire viewing revision if a shortcut write fails", () => {
  const { phone, desktop } = devices();
  const before = setPreferences(manual, phone).preferences;
  phone.$client.exec(
    "CREATE TRIGGER stop_shortcuts BEFORE INSERT ON kv WHEN NEW.key='settings.shortcuts' BEGIN SELECT RAISE(ABORT,'busy'); END",
  );
  const edit = { ...before, country: null, shortcuts: [ticket] };
  expect(() => setPreferences(edit, desktop)).toThrow();
  expect(getPreferences(phone)).toEqual(before);
  phone.$client.exec("DROP TRIGGER stop_shortcuts");
  expect(setPreferences(edit, desktop).saved).toBe(true);
  expect(getPreferences(phone)).toEqual({ ...edit, revision: 2 });
});

it("refuses to overwrite unsupported private records or accept invalid destinations", () => {
  const { phone, desktop } = devices();
  setPreferences(manual, phone);
  const invalid = { ...ticket, origin: "http://airship.example" };
  expect(preferencesSchema.safeParse({ ...manual, shortcuts: [ticket] }).success).toBe(true);
  expect(preferencesSchema.safeParse({ ...manual, shortcuts: [invalid] }).success).toBe(false);
  expect(() => setPreferences({ ...manual, revision: 1, shortcuts: [invalid] }, phone)).toThrow();
  const row = {
    key: "settings.shortcuts",
    value: JSON.stringify({ version: 2, shortcuts: [ticket] }),
  };
  phone.insert(kv).values(row).run();
  expect(() => getPreferences(desktop)).toThrow(/^Cannot read saved shortcuts$/);
  expect(() => setPreferences({ ...manual, revision: 1 }, desktop)).toThrow(
    /^Cannot read saved shortcuts$/,
  );
  expect(phone.select().from(kv).all()).toContainEqual(row);
});

it("shares the automatic lookup opt-out across devices and preserves it on legacy saves", () => {
  const { phone, desktop } = devices();
  const legacy = { ...manual, shortcuts: [ticket] };
  const first = setPreferences(legacy, phone).preferences;
  const edit = { ...first, autoLookup: false };
  expect(preferencesSchema.parse(edit)).toEqual(edit);
  const saved = { ...edit, revision: 2 };
  expect(setPreferences(edit, desktop)).toEqual({ saved: true, preferences: saved });
  expect(getPreferences(phone)).toEqual(saved);
  expect(setPreferences({ ...first, autoLookup: true }, phone)).toEqual({
    saved: false,
    preferences: saved,
  });
  const rows = desktop.select().from(kv).all();
  expect(rows.find((row) => row.key === "settings.viewing")?.value).toBe(
    JSON.stringify({ ...manual, revision: 2 }),
  );
  expect(rows.find((row) => row.key === "settings.shortcuts")?.value).toBe(
    JSON.stringify({ version: 1, shortcuts: [ticket] }),
  );

  const cleared = setPreferences({ ...manual, revision: 2, shortcuts: [] }, phone).preferences;
  expect(cleared.autoLookup).toBe(false);
  const restored = setPreferences({ ...legacy, revision: 3 }, desktop).preferences;
  expect(restored.autoLookup).toBe(false);
  expect(setPreferences({ ...restored, autoLookup: true }, phone).saved).toBe(true);
  expect(getPreferences(desktop).autoLookup).toBe(true);
});
