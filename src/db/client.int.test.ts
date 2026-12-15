import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { openDatabase } from "./client";
import { kv } from "./schema";

const roots: string[] = [];
function dataDir() {
  const root = mkdtempSync(join(tmpdir(), "tracktv-db-"));
  roots.push(root);
  return join(root, "volume");
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("migrates a fresh volume, enforces foreign keys and preserves values across boots", () => {
  const dir = dataDir();
  const first = openDatabase(dir);
  try {
    expect(first.$client.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(first.$client.pragma("journal_mode", { simple: true })).toBe("wal");
    first.insert(kv).values({ key: "test", value: "persisted" }).run();
  } finally {
    first.$client.close();
  }
  const reopened = openDatabase(dir);
  try {
    expect(reopened.select().from(kv).all()).toEqual([{ key: "test", value: "persisted" }]);
  } finally {
    reopened.$client.close();
  }
});

it("propagates migration failure so startup cannot serve an unusable DB", () => {
  const dir = dataDir();
  expect(() => openDatabase(dir, join(dir, "missing-migrations"))).toThrow(/journal/);
});
