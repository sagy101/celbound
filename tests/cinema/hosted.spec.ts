import { expect, test, type Page } from "@playwright/test";
import { testPassphrase, unlockHome } from "../e2e/app-fixture";
import { button, cinemaFixture, episodeVideo, seedCinema } from "./cinema-fixture";
import { hosted, mismatch, withHostedServer, withLoopbackProxy } from "./hosted-server";

async function signIn(page: Page, site: string) {
  await page.goto(site + "/");
  await page.getByLabel("Passphrase").fill(testPassphrase());
  await button(page, "Unlock").click();
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  await page.goto(site + "/show/3111");
  await expect(button(page, "Mark S01E02 watched")).toBeVisible();
}

test("only the pinned HTTPS phone origin can connect and play native video", async () => {
  await withHostedServer(async (page, db) => {
    seedCinema(db);
    const unexpected: string[] = [];
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== hosted && url.origin !== mismatch) {
        unexpected.push(url.origin);
        return route.abort();
      }
      const headers = await request.allHeaders();
      const traffic = JSON.stringify([url.href, headers, request.postData()]);
      expect(traffic.includes(fixture.token)).toBe(false);
      expect(traffic.includes("fixture.download.real-debrid.com/video")).toBe(false);
      return route.continue();
    });
    const fixture = await cinemaFixture(page);
    await page.goto("/login");
    expect(await page.evaluate(() => window.isSecureContext && navigator.maxTouchPoints > 0)).toBe(
      true,
    );
    const screenStatus = () =>
      page.evaluate(async () => (await fetch("/cinema-screen", { redirect: "error" })).status);
    expect(await screenStatus()).toBe(401);

    await signIn(page, mismatch);
    await button(page, "Settings").click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expect(page.getByLabel("Real-Debrid API token")).toHaveCount(0);
    await expect(button(page, "Connect Real-Debrid")).toHaveCount(0);
    await expect(button(page, "Test player")).toHaveCount(0);
    expect(await screenStatus()).toBe(404);
    expect(fixture.calls).toEqual([]);

    await signIn(page, hosted);
    await expect(button(page, "Find a stream for S01E02")).toHaveCount(0);
    await button(page, "Settings").click();
    await expect(button(page, "Connect Real-Debrid")).toBeVisible();
    await page.getByLabel("Real-Debrid API token").fill(fixture.token);
    expect(fixture.calls).toEqual([]);
    const [account] = await Promise.all([
      page.waitForRequest(
        (request) => request.method() === "POST" && request.headers()["x-tsr-serverfn"] === "true",
      ),
      button(page, "Connect Real-Debrid").click(),
    ]);
    await expect(button(page, "Disconnect")).toBeVisible();
    expect(fixture.calls).toEqual(["user"]);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'").all()).toHaveLength(1);
    await page.keyboard.press("Escape");
    await button(page, "Find a stream for S01E02").click();
    await expect(button(page, "Play")).toBeDisabled();
    expect(fixture.calls).not.toContain("unrestrict/link");
    expect(fixture.ranges).toEqual([]);
    await page.getByLabel(/permission to play/).check();
    const [screen] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === hosted + "/cinema-screen" && r.request().method() === "GET",
      ),
      button(page, "Play").click(),
    ]);
    expect(screen.status()).toBe(200);
    expect(screen.headers()).toMatchObject({
      "cross-origin-embedder-policy": "credentialless",
      "referrer-policy": "no-referrer",
    });
    const video = episodeVideo(page);
    await expect(video).toBeVisible();
    await button(page, "Play").click();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.5);
    await button(page, "Pause").click();
    await expect(video).toHaveJSProperty("paused", true);
    await expect
      .poll(() =>
        db.prepare("SELECT position FROM playback_progress WHERE episode_id=31112").pluck().get(),
      )
      .toBeGreaterThan(0);
    expect(fixture.ranges).toContain("bytes=0-");
    expect(fixture.calls.filter((call) => call === "unrestrict/link")).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
    await button(page, "Settings").click();
    await button(page, "Disconnect").click();
    await expect(button(page, "Connect Real-Debrid")).toBeVisible();
    await expect
      .poll(() => db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'").all())
      .toEqual([]);
    // A second signed-in host must also be denied at the command boundary.
    // Replay only the account request, without any tab grant or provider credentials.
    await page.goto(mismatch + "/show/3111");
    await expect(button(page, "Mark S01E02 watched")).toBeVisible();
    const denied = await page.evaluate(async (path) => {
      const response = await fetch(path, {
        method: "POST",
        headers: { "x-tsr-serverfn": "true" },
      });
      return (await response.text()).includes("Playback unavailable");
    }, new URL(account.url()).pathname);
    expect(denied).toBe(true);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'").all()).toEqual([]);
    expect(unexpected).toEqual([]);
  });
});

for (const mode of ["rewritten", "stripped"] as const) {
  test(
    "loopback-only setup stays hidden on an HTTPS proxy with " + mode + " forwarding",
    async () => {
      await withLoopbackProxy(mode, async (page) => {
        const fixture = await cinemaFixture(page);
        await unlockHome(page);
        await expect(page.locator(".key-guide:enabled")).toBeAttached();
        await button(page, "Settings").click();
        await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
        await expect(page.getByLabel("Real-Debrid API token")).toHaveCount(0);
        await expect(button(page, "Connect Real-Debrid")).toHaveCount(0);
        await expect(button(page, "Test player")).toHaveCount(0);
        if (mode === "rewritten") {
          const status = await page.evaluate(
            async () => (await fetch("/cinema-screen", { redirect: "error" })).status,
          );
          expect(status).toBe(404);
        }
        expect(fixture.calls).toEqual([]);
      });
    },
  );
}

async function openSetup(page: Page) {
  await unlockHome(page);
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  await button(page, "Settings").click();
  await expect(page.getByLabel("Real-Debrid API token")).toHaveValue("");
  await expect(button(page, "Connect Real-Debrid")).toBeVisible();
  await expect(button(page, "Disconnect")).toHaveCount(0);
}

test("Test player works on hosted HTTPS before connecting without provider or playback activity", async () => {
  await withHostedServer(async (page, db) => {
    const external: string[] = [];
    await page.route("**/*", (route) => {
      const origin = new URL(route.request().url()).origin;
      if (origin === hosted) return route.continue();
      external.push(origin);
      return route.abort();
    });
    const grants = db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'");
    await openSetup(page);
    await button(page, "Test player").click();
    const sample = page.getByRole("dialog", { name: "Playback test" });
    const video = sample.locator("video");
    await expect(sample.getByRole("combobox", { name: "Subtitles Playback test" })).toHaveValue(
      "en",
    );
    await expect(video).toHaveJSProperty("paused", true);
    expect(await video.evaluate((v: HTMLVideoElement) => new URL(v.currentSrc).origin)).toBe(
      hosted,
    );
    await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
    await button(page, "Play").click();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.25);
    expect(grants.all()).toEqual([]);
    await button(page, "Pause").click();
    await page.keyboard.press("Escape");
    await expect(button(page, "Test player")).toBeFocused();
    await expect(button(page, "Connect Real-Debrid")).toBeVisible();
    await expect(page.getByLabel("Real-Debrid API token")).toHaveValue("");
    expect(external).toEqual([]);
    expect(grants.all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_progress").all()).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM watch_state").all()).toEqual([]);
    expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
  });
});

test("hosted HTTPS reports a browser connection failure when CORS blocks the provider profile", async () => {
  await withHostedServer(async (page, db) => {
    const account = "https://api.real-debrid.com/rest/1.0/user";
    const calls: string[] = [];
    await page.route("**/*", (route) => {
      const request = route.request();
      if (new URL(request.url()).origin === hosted) return route.continue();
      if (request.url() === account && request.method() === "OPTIONS")
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": hosted,
            "access-control-allow-headers": "authorization",
            "access-control-allow-methods": "GET",
          },
        });
      calls.push(request.method() + " " + request.url());
      if (request.url() !== account || request.method() !== "GET") return route.abort();
      // A valid account would connect if Chromium could read this response.
      // Explicitly name a different origin because Playwright adds CORS headers when omitted.
      return route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": mismatch },
        json: { type: "premium", premium: 7200 },
      });
    });
    await openSetup(page);
    await page.getByLabel("Real-Debrid API token").fill("fictional-blocked-provider");
    await Promise.all([
      page.waitForEvent(
        "requestfailed",
        (request) => request.url() === account && request.method() === "GET",
      ),
      button(page, "Connect Real-Debrid").click(),
    ]);
    await expect(
      page.getByText(
        "This browser couldn’t complete the Real-Debrid account check. Try again later.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(button(page, "Disconnect")).toHaveCount(0);
    await expect(button(page, "Connect Real-Debrid")).toBeEnabled();
    expect(calls).toEqual(["GET " + account]);
    await expect
      .poll(() => db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'").all())
      .toEqual([]);
  });
});
