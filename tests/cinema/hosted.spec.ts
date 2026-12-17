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
    await expect(button(page, "Test player")).toBeVisible();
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
