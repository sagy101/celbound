import { playbackPreferencesSchema } from "./playback-preferences";
import { getPlaybackPreferences, setPlaybackPreferences } from "./playback-preferences.server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { openDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { emptyPreferences, preferencesSchema } from "./preferences";
import { getPreferences, setPreferences } from "./preferences.server";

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

it("persists playback independently across devices and rejects stale language edits", () => {
  const { phone, desktop } = devices();
  const initial = { audio: "ja", subtitles: "en", revision: 0 };
  expect(getPlaybackPreferences(phone)).toEqual(initial);
  expect(phone.select().from(kv).all()).toEqual([]);
  const viewing = setPreferences(manual, desktop).preferences;
  const choices = { audio: "original", subtitles: "off", revision: 0 };
  const preferences = { ...choices, revision: 1 };
  expect(setPlaybackPreferences(choices, phone)).toEqual({ saved: true, preferences });
  expect(getPlaybackPreferences(desktop)).toEqual(preferences);
  expect(setPlaybackPreferences({ ...initial, audio: "he" }, desktop)).toEqual({
    saved: false,
    preferences,
  });
  expect(getPreferences(phone)).toEqual(viewing);
  expect(setPreferences({ ...viewing, country: "CA" }, desktop).saved).toBe(true);
  expect(getPlaybackPreferences(phone)).toEqual(preferences);
  expect(
    phone
      .select()
      .from(kv)
      .all()
      .map((row) => row.key)
      .sort(),
  ).toEqual(["settings.playback", "settings.viewing"]);
});

it("keeps invalid data and credentials out of playback settings", () => {
  const { phone } = devices();
  const defaults = getPlaybackPreferences(phone);
  for (const invalid of [
    { audio: "off" },
    { subtitles: "original" },
    { revision: -1 },
    { revision: 1.2 },
    { token: "example" },
  ]) {
    expect(playbackPreferencesSchema.safeParse({ ...defaults, ...invalid }).success).toBe(false);
  }
  const untrusted = { ...defaults, token: "example" };
  expect(() => setPlaybackPreferences(untrusted, phone)).toThrow();
  expect(phone.select().from(kv).all()).toEqual([]);
  phone
    .insert(kv)
    .values({ key: "settings.playback", value: JSON.stringify(defaults) })
    .run();
  expect(() => getPlaybackPreferences(phone)).toThrow();
  expect(() => setPlaybackPreferences(defaults, phone)).toThrow();
  expect(getPreferences(phone)).toEqual(emptyPreferences);
});
