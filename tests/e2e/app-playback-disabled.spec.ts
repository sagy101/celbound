import { test, expect } from "@playwright/test";
import { testDatabase, unlockHome } from "./app-fixture";
import { seedCinema } from "../cinema/cinema-fixture";

test("a tracking-only install has neither playback setup nor silent provider lookups", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  const external: string[] = [];
  try {
    seedCinema(db);
    await page.route("**/*", (r) => {
      const { origin, hostname } = new URL(r.request().url());
      if (origin === baseURL) return r.continue();
      if (/real-debrid|torrentio/.test(hostname)) external.push(hostname);
      return r.abort();
    });
    await unlockHome(page);
    await expect(page.locator(".key-guide:enabled")).toBeAttached();
    await expect(
      page.getByRole("button", { name: /^(Play|Resume|Replay|Find a stream for).*S01/ }),
    ).toHaveCount(0);
    await page.goto("/show/3111");
    await expect(page.getByRole("button", { name: "Mark S01E02 watched" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^(Play|Resume|Replay|Find a stream for).*S01/ }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Recommendation research" }).click();
    await expect(page.getByRole("switch", { name: "Collect signals" })).toBeVisible();
    await expect(page.getByLabel("Real-Debrid API token")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "Include Cinema playback" })).toHaveCount(0);
    expect(external).toEqual([]);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/*'").all()).toEqual([]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});
