import { expect, test, type Page } from "@playwright/test";
import { testDatabase } from "../e2e/app-fixture";
import { button, connectCinema, seedCinema } from "./cinema-fixture";

declare global {
  interface Window {
    reportMediaBlock: (url: string) => Promise<void>;
  }
}

test.use({ reducedMotion: "reduce" });

const download = "https://fixture.download.real-debrid.com/video";
const blocked = "https://blocked.invalid/episode.webm";

async function openChoice(page: Page, baseURL: string | undefined) {
  const writes: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.hostname === "api.real-debrid.com")
      writes.push(url.pathname);
  });
  const fixture = await connectCinema(page, baseURL);
  await page.keyboard.press("Escape");
  await button(page, "Find a stream for S01E02").click();
  await expect(page.getByRole("dialog")).toContainText("The Old Hangar");
  await expect(button(page, "Play")).toBeDisabled();
  expect(writes).toEqual([]);
  expect(fixture.ranges).toEqual([]);
  await page.getByLabel(/permission to play/).check();
  await expect(button(page, "Play")).toBeEnabled();
  expect(writes).toEqual([]);
  return { writes, fixture };
}

test("a newer watch decision stops delivery before generating a link", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { writes, fixture } = await openChoice(page, baseURL);
    db.exec("INSERT INTO watch_state VALUES (31112,1,'2025-01-01','manual')");
    await button(page, "Play").click();
    await expect(
      page.getByRole("status").filter({ hasText: "The episode selection changed" }),
    ).toBeVisible();
    expect(writes).toEqual([]);
    expect(fixture.ranges).toEqual([]);
    await expect(page.locator("video")).toHaveCount(0);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(button(page, "Mark S01E02 unwatched")).toBeVisible();
    await expect(button(page, "Mark S01E01 watched")).toBeVisible();
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("native video cannot follow a redirect off the delivery host after a successful range probe", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { writes, fixture } = await openChoice(page, baseURL);
    const ranges: string[] = [];
    const policy: string[] = [];
    const external: string[] = [];
    await page.exposeFunction("reportMediaBlock", (url: string) => {
      policy.push(url);
    });
    await page.evaluate(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        if (event.effectiveDirective === "media-src")
          void window.reportMediaBlock(event.blockedURI);
      });
    });
    await page.route(blocked, (route) => {
      external.push(route.request().url());
      return route.abort();
    });
    await page.route(download, (route) => {
      if (route.request().resourceType() !== "media") return route.fallback();
      ranges.push(route.request().headers().range ?? "");
      return route.fulfill({
        status: 302,
        headers: { "Access-Control-Allow-Origin": "*", Location: blocked },
      });
    });
    await button(page, "Play").click();
    await expect(page.getByRole("alert")).toContainText("Can’t play this episode");
    expect(writes).toEqual(["/rest/1.0/unrestrict/link"]);
    expect(fixture.ranges).toEqual(["bytes=0-0"]);
    expect(ranges).toContain("bytes=0-");
    // Chromium reports the original media URL when it blocks the redirect.
    await expect.poll(() => policy).toContain(download);
    expect(external).toEqual([]);
    await button(page, "Where to watch").click();
    const alternatives = page.getByRole("dialog", { name: "Where to watch S01E02" });
    await expect(alternatives).toContainText("The Old Hangar");
    await expect(alternatives).not.toContainText("Departure");
    await expect(alternatives.getByRole("button", { name: /stream|Play S01E02/ })).toHaveCount(0);
    expect(writes).toEqual(["/rest/1.0/unrestrict/link"]);
    await page.keyboard.press("Escape");
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    expect(db.prepare("SELECT episode_id FROM playback_progress").all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM watch_state").all()).toEqual([]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("a missing Up Next stream opens the selected service listings without a provider write", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    // Leave a gap in an in-progress series. Only episode two has a stream.
    db.exec("INSERT INTO watch_state VALUES (31112,1,'2025-01-01','manual')");
    const fixture = await connectCinema(page, baseURL);
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Up Next", exact: true }).click();
    const find = button(page, "Find a stream for Sky Courier · S01E01");
    await find.click();
    await button(page, "Where to watch").click();
    const directory = page.getByRole("dialog", { name: "Where to watch S01E01" });
    await expect(directory).toContainText("Departure");
    await expect(directory).not.toContainText("The Old Hangar");
    await page.keyboard.press("Escape");
    await expect(find).toBeFocused();
    expect(fixture.calls).toEqual(["user"]);
    expect(db.prepare("SELECT episode_id FROM watch_state").pluck().all()).toEqual([31112]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});
