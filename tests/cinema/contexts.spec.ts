import { expect, test, type Page, type Request } from "@playwright/test";
import { testDatabase, unlockHome } from "../e2e/app-fixture";
import { button, connectCinema, seedCinema } from "./cinema-fixture";

test.use({ reducedMotion: "reduce" });

async function expectTracker(page: Page) {
  await expect(button(page, "Mark S01E02 watched")).toBeVisible();
  await expect(button(page, /^(Find a stream for|Play|Replay|Resume) S01/)).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);
  await button(page, "Settings").click();
  await expect(page.getByLabel("Real-Debrid API token")).toHaveValue("");
  await expect(button(page, "Connect Real-Debrid")).toBeVisible();
  await expect(button(page, "Test player")).toHaveCount(0);
  await page.keyboard.press("Escape");
}

// Send only the fictional lookup and its tab grant. Each local context supplies its own login.
async function lookup(page: Page, request: Request) {
  const url = new URL(request.url());
  const grant = request.headers()["x-cinema-tab"];
  const data = request.postData();
  if (!grant || !data || url.origin !== new URL(page.url()).origin || url.hostname !== "127.0.0.1")
    throw Error("Expected a local Cinema request");
  const response = await page.request.post(url.href, {
    headers: {
      origin: url.origin,
      "content-type": "application/json",
      "x-tsr-serverfn": "true",
      "x-cinema-tab": grant,
    },
    data,
    maxRedirects: 0,
  });
  const text = await response.text();
  return {
    matches: text.includes("Sky Courier"),
    rejected: text.includes("Invalid playback connection"),
  };
}

test("a connected browser cannot enable another context and disconnect retires the original grant", async ({
  browser,
  page,
  baseURL,
}) => {
  if (!baseURL) throw Error("Missing test origin");
  const db = testDatabase();
  const other = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const grants = () =>
    db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'").all().length;
  try {
    seedCinema(db);
    const before = grants();
    const fixture = await connectCinema(page, baseURL);
    await page.keyboard.press("Escape");
    const request = page.waitForRequest(
      (req) => !!req.headers()["x-cinema-tab"] && req.method() === "POST",
    );
    await button(page, "Find a stream for S01E02").click();
    await expect(page.getByLabel(/permission to play/)).toBeVisible();
    const choice = await request;
    expect(grants()).toBe(before + 1);
    const tracker = await other.newPage();
    const leaks: string[] = [];
    await tracker.route("**/*", (route) => {
      const req = route.request();
      if (new URL(req.url()).origin !== baseURL) {
        leaks.push("external");
        return route.abort();
      }
      if (req.headers()["x-cinema-tab"] || req.url() === choice.url())
        leaks.push("lookup or grant");
      return route.continue();
    });
    // Login cookies have one-second resolution. Exercise distinct logins on the same deployment.
    const second = Math.floor(Date.now() / 1000);
    await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(second);
    await unlockHome(tracker);
    await expect(tracker.locator(".key-guide:enabled")).toBeAttached();
    await tracker.goto("/show/3111");
    await expectTracker(tracker);
    expect(grants()).toBe(before + 1);
    expect(await lookup(page, choice)).toEqual({ matches: true, rejected: false });
    expect(await lookup(tracker, choice)).toEqual({ matches: false, rejected: true });
    await page.keyboard.press("Escape");
    await button(page, "Settings").click();
    await button(page, "Disconnect").click();
    await expect(button(page, "Connect Real-Debrid")).toBeVisible();
    await expect.poll(grants).toBe(before);
    await page.keyboard.press("Escape");
    await expectTracker(page);
    expect(await lookup(page, choice)).toEqual({ matches: false, rejected: true });
    await tracker.reload();
    await expectTracker(tracker);
    expect(leaks).toEqual([]);
    expect(grants()).toBe(before);
    expect(fixture.calls).toEqual(["user", "torrents?limit=5000", "torrents/info/test"]);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
  } finally {
    await other.close();
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});
