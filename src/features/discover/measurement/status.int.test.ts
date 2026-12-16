import { expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { kv } from "../../../db/schema";
import { interval } from "../../research/store.server";
import { registerIssue } from "./exposure";
import {
  archiveView,
  expose,
  id,
  pick,
  start,
  startMeasurement,
  stopMeasurement,
} from "./measurement-fixture";
import { followUp } from "./follow-up";
import { recordReaction } from "./record-reaction";
import { measurementStatus } from "./status.server";

it("does not enroll a restored library or update its legacy receipts from environment flags", () => {
  const db = getDatabase();
  db.delete(kv).run();
  for (const section of ["", "archive/"]) {
    db.insert(kv)
      .values({
        key: "discover/follow/2026-01-01/" + section + String(id),
        value: JSON.stringify({ seen: start }),
      })
      .run();
  }
  const before = db.select().from(kv).all();
  vi.stubEnv("DISCOVER_MEASUREMENT", "1");
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  try {
    expect.soft(measurementStatus()).toEqual({ seasonal: false, archive: false });
    expect.soft(registerIssue(db, [pick], "local")).toBeNull();
    expect.soft(registerIssue(db, [pick], "archive")).toBeNull();
    recordReaction(id, { kind: "added", at: start + 1 });
    expect(db.select().from(kv).all()).toEqual(before);
  } finally {
    vi.stubEnv("DISCOVER_MEASUREMENT", undefined);
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", undefined);
  }
});

it("enables seasonal measurement only on request and requires a separate archive choice", () => {
  const db = getDatabase();
  expect(measurementStatus()).toEqual({ seasonal: true, archive: true });
  archiveView();
  stopMeasurement();
  expect(measurementStatus()).toEqual({ seasonal: false, archive: false });
  startMeasurement(false);
  expect(measurementStatus()).toEqual({ seasonal: true, archive: false });
  expect(registerIssue(db, [pick], "archive")).toBeNull();
  expose();
  recordReaction(id, { kind: "added", at: start + 1 });
  expect(followUps()).toEqual([{ seen: start, added: start + 1 }]);
});

function followUps() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'discover/follow/*' ORDER BY key",
    )
    .all()
    .map(({ value }) => followUp.parse(JSON.parse(value)));
}

it("does not attach a late Add or dismissal to a new enrollment for the same title", () => {
  const prior = interval("library");
  expose();
  archiveView();
  stopMeasurement();
  expect(followUps()).toEqual([]);
  startMeasurement();
  expose();
  archiveView();
  recordReaction(id, { kind: "added", at: start + 1 }, prior);
  recordReaction(id, { kind: "dismissed", at: start + 2 }, null);
  expect(followUps()).toEqual([{ seen: start }, { seen: start }]);
  recordReaction(id, { kind: "dismissed", at: start + 3 }, interval("library"));
  expect(followUps()).toEqual([
    { seen: start, dismissed: start + 3 },
    { seen: start, dismissed: start + 3 },
  ]);
});

it("ignores a restored archive receipt when only seasonal measurement is on", () => {
  stopMeasurement();
  startMeasurement(false);
  expose();
  getDatabase()
    .insert(kv)
    .values({
      key: "discover/follow/2026-01-01/archive/" + String(id),
      value: JSON.stringify({ seen: start, added: start + 1 }),
    })
    .run();
  recordReaction(id, { kind: "added", at: start + 2 });
  expect(followUps()).toEqual([
    { seen: start, added: start + 2 },
    { seen: start, added: start + 1 },
  ]);
});
