import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, vi } from "vitest";
import { getDatabase } from "../db/client";
import { hashPassphrase } from "../lib/passphrase";

// Call once per isolated test file. The application caches its connection per process.
export function setupSuiteDatabase(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  beforeAll(async () => {
    vi.stubEnv("DATA_DIR", dir);
    vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
  });
  afterAll(() => {
    try {
      getDatabase().$client.close();
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return dir;
}
