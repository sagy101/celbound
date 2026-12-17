import { test, expect } from "@playwright/test";
import { testDatabase } from "../e2e/app-fixture";
import { button, connectCinema, seedCinema } from "./cinema-fixture";

test.use({
  viewport: { width: 360, height: 800 },
  hasTouch: true,
  isMobile: true,
  reducedMotion: "reduce",
});
test("opt-in device plays the guide episode, distinct from the queue, without research by default", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const fixture = await connectCinema(page, baseURL);
    await page.keyboard.press("Escape");
    await button(page, "Find a stream for S01E02").click();
    await page.getByLabel(/permission to play/).check();
    await button(page, "Play").click();
    await expect(page.locator("video")).toBeVisible();
    await button(page, "Play").click();
    const time = () =>
      page.locator("video").evaluate((element: HTMLVideoElement) => element.currentTime);
    await expect.poll(time).toBeGreaterThan(1);
    await button(page, "Pause").click();
    const paused = await time();
    await page.keyboard.press("Escape");
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    await button(page, /^Resume S01E02 at 00:0/).click();
    await page.getByLabel(/permission to play/).check();
    await button(page, "Play").click();
    await expect.poll(time).toBeCloseTo(paused, 1);
    await button(page, "Play").click();
    await expect(page.getByText("S01E02 marked watched")).toBeVisible({ timeout: 9000 });
    await button(page, "Undo").click();
    await expect(button(page, "Undo")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    await expect(button(page, /^Resume S01E02/)).toHaveCount(0);
    await expect(button(page, "Mark S01E01 watched")).toBeVisible();
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
    expect(fixture.ranges).toContain("bytes=0-0");
    await button(page, "Settings").click();
    await button(page, "Disconnect").click();
    await expect(button(page, "Connect Real-Debrid")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button(page, "Find a stream for S01E02")).toHaveCount(0);
    await expect(button(page, /^(Play|Replay|Resume) S01/)).toHaveCount(0);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});
