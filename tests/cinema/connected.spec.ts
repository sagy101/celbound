import { test, expect, type Page } from "@playwright/test";
import { testDatabase } from "../e2e/app-fixture";
import { button, connectCinema, episodeVideo, seedCinema } from "./cinema-fixture";

async function openPlayer(page: Page) {
  await page.getByLabel(/permission to play/).check();
  const screen = new URL("/cinema-screen", page.url()).href;
  const [response] = await Promise.all([
    page.waitForResponse((reply) => reply.url() === screen && reply.request().method() === "GET"),
    button(page, "Play").click(),
  ]);
  expect(response.request().resourceType()).toBe("document");
  expect(response.status()).toBe(200);
  expect(response.headers()).toMatchObject({
    "cross-origin-embedder-policy": "credentialless",
    "referrer-policy": "no-referrer",
  });
  await expect(episodeVideo(page)).toBeVisible();
  await expect(page.locator("video")).toHaveCount(0);
}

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
    await openPlayer(page);
    const video = episodeVideo(page);
    await button(page, "Play").click();
    const time = () => video.evaluate((element: HTMLVideoElement) => element.currentTime);
    await expect.poll(time).toBeGreaterThan(1);
    await button(page, "Pause").click();
    await expect(video).toHaveJSProperty("paused", true);
    const paused = await time();
    await page.keyboard.press("Escape");
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
    await button(page, /^Resume S01E02 at 00:0/).click();
    await openPlayer(page);
    await expect.poll(time).toBeCloseTo(paused, 1);
    await button(page, "Play").click();
    await expect
      .poll(() =>
        video.evaluate((element: HTMLVideoElement) =>
          element.played.length ? element.played.start(0) : -1,
        ),
      )
      .toBeCloseTo(paused, 1);
    await expect(page.getByText("S01E02 marked watched")).toBeVisible({ timeout: 9000 });
    await button(page, "Undo").click();
    await expect(button(page, "Undo")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    await expect(button(page, /^Resume S01E02/)).toHaveCount(0);
    await expect(button(page, "Mark S01E01 watched")).toBeVisible();
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
    expect(fixture.ranges).toContain("bytes=0-");
    expect(fixture.ranges).not.toContain("bytes=0-0");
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
