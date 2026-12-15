import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase } from "../../db/client";
import { previousVisit, visitSummary } from "./visit";

it("keeps the last distinct visit through reloads and restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "tracktv-visit-"));
  const db = openDatabase(dir);
  try {
    expect(previousVisit("2026-01-01", db)).toBeNull();
    expect(previousVisit("2026-01-01", db)).toBeNull();
    expect(visitSummary("2026-01-10", db)).toEqual({ previous: "2026-01-01", needsVisit: true });
    expect(previousVisit("2026-02-03", db)).toBe("2026-01-01");
  } finally {
    db.$client.close();
  }
  const reopened = openDatabase(dir);
  try {
    expect(visitSummary("2026-02-03", reopened)).toEqual({
      previous: "2026-01-01",
      needsVisit: false,
    });
    expect(previousVisit("2026-02-03", reopened)).toBe("2026-01-01");
    expect(previousVisit("2026-02-04", reopened)).toBe("2026-02-03");
  } finally {
    reopened.$client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
