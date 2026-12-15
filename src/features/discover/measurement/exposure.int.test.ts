import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { openDatabase } from "../../../db/client";
import { kv } from "../../../db/schema";
import { registerIssue, recordView } from "./exposure";
import { measurementStatus } from "./status.server";

it("requires opt-in, accepts published slots only and counts a title once per issue across devices", () => {
  const directory = mkdtempSync(join(tmpdir(), "exposure-"));
  const db = openDatabase(directory);
  const rows = () =>
    db
      .select()
      .from(kv)
      .all()
      .filter((r) => r.key.startsWith("discover/view/"));
  const now = Date.UTC(2026, 11, 14, 8);
  const cards = [
    { tmdbId: 101, id: 11 },
    { tmdbId: 101, id: 12 },
    { tmdbId: 102, id: 13 },
  ];
  try {
    vi.stubEnv("DISCOVER_MEASUREMENT", "");
    expect(registerIssue(db, cards, "unavailable", now)).toBeNull();
    expect(db.select().from(kv).all()).toEqual([]);
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    const issue = registerIssue(db, cards, "unavailable", now);
    if (!issue) throw Error("No issue");
    expect(registerIssue(db, cards, "unavailable", now + 5000)).toBe(issue);
    expect(rows()).toEqual([]);
    const input = { issue, id: 11, position: 1, lead: true, kind: "dwell" as const };
    expect(() => {
      recordView(db, { ...input, id: 14 }, now);
    }).toThrow(/published/);
    expect(() => {
      recordView(db, { ...input, position: 7 }, now);
    }).toThrow();
    expect(() => {
      recordView(db, { ...input, position: 2, lead: false }, now);
    }).toThrow(/position/);
    recordView(db, input, now + 6000);
    const alias = registerIssue(db, [{ id: 22, tmdbId: 101 }], "local", now + 7000);
    if (!alias) throw Error("No alias");
    recordView(db, { ...input, issue: alias, id: 22 }, now + 8000);
    recordView(db, { ...input, id: 12, kind: "action", position: 2, lead: false }, now + 9000);
    recordView(db, input, now + 11000);
    const [row] = rows();
    expect(rows()).toHaveLength(1);
    expect(JSON.parse(row?.value ?? "null")).toEqual({
      at: now + 6000,
      tmdbId: 101,
      section: "picks",
      position: 1,
      lead: true,
      issue,
      publishedPosition: 1,
      requested: "claude",
      served: "local",
      fallback: "unavailable",
      kind: "dwell",
    });
    vi.stubEnv("DISCOVER_MEASUREMENT", "");
    expect(() => {
      recordView(db, { ...input, id: 13 }, now + 12000);
    }).toThrow(/disabled/);
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    const day = 86400000;
    expect(() => {
      recordView(db, input, now + 2 * day);
    }).toThrow(/expired/);
    expect(registerIssue(db, cards, "unavailable", now + day)).not.toBe(issue);
    registerIssue(db, cards, "local", now + 91 * day);
    expect(rows()).toEqual([]);
    expect(db.select().from(kv).all()).toHaveLength(1);
  } finally {
    db.$client.close();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("requires explicit archive collection and a published non-lead slot even beyond six", () => {
  const directory = mkdtempSync(join(tmpdir(), "archive-views-"));
  const db = openDatabase(directory);
  const now = Date.UTC(2026, 0, 1);
  const cards = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, tmdbId: i + 10 }));
  try {
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "");
    expect(registerIssue(db, cards, "archive", now)).toBeNull();
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    const issue = registerIssue(db, cards, "archive", now);
    if (!issue) throw Error("Missing archive issue");
    const input = { issue, id: 7, position: 7, lead: false, kind: "dwell" as const };
    expect(() => {
      recordView(db, { ...input, position: 1, lead: true }, now);
    }).toThrow(/position/);
    expect(() => {
      recordView(db, { ...input, id: 6 }, now);
    }).toThrow(/position/);
    recordView(db, input, now);
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "");
    expect(() => {
      recordView(db, input, now);
    }).toThrow(/disabled/);
    registerIssue(db, cards.slice(0, 1), "local", now + 90 * 86400000);
    expect(db.select().from(kv).all()).toHaveLength(1);
  } finally {
    db.$client.close();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  ["0", "0", false, false],
  ["0", "1", false, false],
  ["1", "0", true, false],
  ["1", "1", true, true],
] as const)(
  "reports the effective measurement gates for seasonal %s and archive %s",
  (main, extra, seasonal, archive) => {
    const directory = mkdtempSync(join(tmpdir(), "measurement-status-"));
    const db = openDatabase(directory);
    const cards = [{ id: 1, tmdbId: 2 }];
    try {
      vi.stubEnv("DISCOVER_MEASUREMENT", main);
      vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", extra);
      expect(measurementStatus()).toEqual({ seasonal, archive });
      expect(Boolean(registerIssue(db, cards, "local"))).toBe(seasonal);
      expect(Boolean(registerIssue(db, cards, "archive"))).toBe(archive);
    } finally {
      db.$client.close();
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
