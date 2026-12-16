import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { openDatabase } from "../db/client";
import { changeResearch, record } from "../features/research/store.server";
import { startResearchMaintenance } from "./research";

it("cleans old diagnostic rows on boot and expires a collection without traffic", () => {
  const dir = mkdtempSync(join(tmpdir(), "research-job-"));
  const db = openDatabase(dir);
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 1, 1, 0, 15));
  let stop: (() => void) | undefined;
  try {
    db.$client.exec("insert into kv values ('discover/view/2025-10-01/old','old')");
    const count = db.$client
      .prepare(
        "select count(*) from kv where key glob 'discover/view/*' or key glob 'research/event/*'",
      )
      .pluck();
    changeResearch(
      { action: "start", revision: 0, days: 90, archive: false, interactions: false },
      db,
    );
    record(
      "library",
      () => ({ kind: "actions", action: "dismiss", animeId: 4, tmdbId: 5 }),
      undefined,
      db,
    );
    db.$client.exec("insert into kv values ('discover/view/2025-10-01/old','old')");
    vi.setSystemTime(Date.UTC(2026, 1, 1, 0, 15) + 90 * 86400000 - 60 * 60000);
    stop = startResearchMaintenance(db);
    expect(count.get()).toBe(1);
    vi.advanceTimersByTime(120 * 60000);
    expect(count.get()).toBe(0);
  } finally {
    stop?.();
    vi.useRealTimers();
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
