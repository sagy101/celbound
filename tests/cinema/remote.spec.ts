import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { remoteFixture, remoteRelease } from "../../scripts/remote-cinema-fixture";
import { unlockHome } from "../e2e/app-fixture";
import { button, cinemaFixture, episodeVideo, seedCinema } from "./cinema-fixture";
import { hosted, withHostedServer } from "./hosted-server";

const intermediateHost = new URL(remoteFixture.intermediate).hostname;
const deliveryCalls = ["list", "info", "unrestrict", "redirect HEAD", "final HEAD"];

function expectPrivate(traffic: string) {
  expect(traffic.includes(remoteFixture.token)).toBe(false);
  expect(traffic.includes("sensitive placeholder")).toBe(false);
  expect(traffic.includes("private-offline-link")).toBe(false);
  expect(traffic.includes(intermediateHost)).toBe(false);
}

async function monitorTraffic(page: Page, responses: string[], matroska = false) {
  const release = remoteRelease(matroska);
  const media = await cinemaFixture(page, undefined, [release]);
  expect(media.candidate.bytes).toBe(release.bytes);
  const unexpected: string[] = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const traffic = JSON.stringify([url.href, await request.allHeaders(), request.postData()]);
    expectPrivate(traffic);
    if (url.href === remoteFixture.download) return route.fallback();
    if (url.origin !== hosted) {
      unexpected.push(url.origin);
      return route.abort();
    }
    expect(traffic.includes("fixture.download.real-debrid.com")).toBe(false);
    return route.continue();
  });
  async function check() {
    expect(unexpected).toEqual([]);
    expect(media.calls).toEqual([]);
    for (const response of responses.splice(0)) expectPrivate(response);
    expectPrivate(
      await page.evaluate(() =>
        JSON.stringify([document.documentElement.outerHTML, localStorage, sessionStorage]),
      ),
    );
  }
  return { check, ranges: media.ranges };
}

test("hosted remote playback keeps the provider account on the server and streams only after permission", async () => {
  const responses: string[] = [];
  await withHostedServer(
    async (page, db) => {
      seedCinema(db);
      const log = join(dirname(db.name), remoteFixture.log);
      const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
      const grants = db.prepare("SELECT key FROM kv WHERE key GLOB 'cinema/grant/*'");
      const traffic = await monitorTraffic(page, responses);
      await unlockHome(page);
      await expect(page.locator(".key-guide:enabled")).toBeAttached();
      await page.goto("/show/3111");
      await expect(button(page, "Mark S01E02 watched")).toBeVisible();
      await expect(button(page, "Find a stream for S01E02")).toHaveCount(0);
      await button(page, "Settings").click();
      await expect(button(page, "Connect Real-Debrid")).toBeVisible();
      await expect(page.getByLabel("Real-Debrid API token")).toHaveCount(0);
      await expect(page.getByRole("checkbox", { name: "Remember this device" })).toHaveCount(0);
      expect(grants.all()).toEqual([]);
      expect(calls()).toEqual([]);

      await button(page, "Connect Real-Debrid").click();
      await expect(button(page, "Disconnect")).toBeVisible();
      expect(calls()).toEqual(["user"]);
      expect(grants.all()).toHaveLength(1);
      await page.keyboard.press("Escape");
      await button(page, "Find a stream for S01E02").click();
      await expect(button(page, "Play")).toBeDisabled();
      const discovery = ["user", "list", "info"];
      expect(calls()).toEqual(discovery);
      await page.getByLabel(/permission to play/).check();
      await expect(button(page, "Play")).toBeEnabled();
      expect(calls()).toEqual(discovery);
      expect(traffic.ranges).toEqual([]);
      await traffic.check();

      await button(page, "Play").click();
      const video = episodeVideo(page);
      await expect(video).toHaveJSProperty("currentSrc", remoteFixture.download);
      const delivery = [...discovery, ...deliveryCalls];
      expect(calls()).toEqual(delivery);
      await button(page, "Play").click();
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.5);
      await button(page, "Pause").click();
      await expect
        .poll(() =>
          db.prepare("SELECT position FROM playback_progress WHERE episode_id=31112").pluck().get(),
        )
        .toBeGreaterThan(0);
      expect(traffic.ranges).toContain("bytes=0-");
      expect(responses.some((reply) => reply.includes("fixture.download.real-debrid.com"))).toBe(
        true,
      );
      await traffic.check();
      await page.keyboard.press("Escape");
      await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
      await button(page, "Settings").click();
      await button(page, "Disconnect").click();
      await expect(button(page, "Connect Real-Debrid")).toBeVisible();
      await expect.poll(() => grants.all()).toEqual([]);
      expect(calls()).toEqual(delivery);
      await traffic.check();
    },
    { responses },
  );
});

test("hosted Prepare & play requires permission, transfers once and offers the ready episode next time", async () => {
  const responses: string[] = [];
  await withHostedServer(
    async (page, db) => {
      seedCinema(db);
      const log = join(dirname(db.name), remoteFixture.log);
      const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
      const traffic = await monitorTraffic(page, responses, true);
      await unlockHome(page);
      await expect(page.locator(".key-guide:enabled")).toBeAttached();
      await page.goto("/show/3111");
      await button(page, "Settings").click();
      await button(page, "Connect Real-Debrid").click();
      await expect(button(page, "Disconnect")).toBeVisible();
      await page.keyboard.press("Escape");

      const find = button(page, "Find a stream for S01E02");
      const prepare = button(page, "Prepare & play");
      const permission = page.getByLabel(/permission to copy and play/);
      await find.click();
      await expect(prepare).toBeDisabled();
      await expect(
        page.getByRole("heading", { name: "S01E02 · Sky Courier · The Old Hangar", exact: true }),
      ).toBeVisible();
      await expect(permission).not.toBeChecked();
      await permission.check();
      await expect(prepare).toBeEnabled();
      expect(calls()).toEqual(["user", "list"]);
      await page.keyboard.press("Escape");
      await find.click();
      await expect(prepare).toBeDisabled();
      await expect(permission).not.toBeChecked();
      await permission.check();
      const discovery = ["user", "list", "list"];
      await expect(prepare).toBeEnabled();
      expect(calls()).toEqual(discovery);
      expect(traffic.ranges).toEqual([]);
      await traffic.check();

      await prepare.click();
      const meter = page.getByRole("progressbar", { name: "Episode preparation" });
      await expect(meter).toBeVisible();
      await expect(meter).toHaveJSProperty("value", 61, { timeout: 10000 });
      const preparing = [...discovery, "list", "add", "info", "select", "info"];
      expect(calls()).toEqual(preparing);
      expect(traffic.ranges).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
      const video = episodeVideo(page);
      await expect(video).toHaveJSProperty("currentSrc", remoteFixture.download, { timeout: 8000 });
      const delivered = [...preparing, "info", ...deliveryCalls];
      expect(calls()).toEqual(delivered);
      await button(page, "Play").click();
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.5);
      await button(page, "Pause").click();
      await page.keyboard.press("Escape");
      await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
      await button(page, /^(?:Resume|Play|Find a stream for) S01E02/).click();
      await expect(button(page, "Play")).toBeDisabled();
      await expect(page.getByLabel(/permission to play/)).not.toBeChecked();
      await expect(prepare).toHaveCount(0);
      expect(calls()).toEqual([...delivered, "list", "info"]);
      expect(traffic.ranges).toEqual(["bytes=0-"]);
      await traffic.check();
    },
    { responses, matroska: true, prepare: true },
  );
});

test("hosted Prepare & play explains a Real-Debrid file refusal without leaking details or retrying", async () => {
  const responses: string[] = [];
  await withHostedServer(
    async (page, db) => {
      seedCinema(db);
      const log = join(dirname(db.name), remoteFixture.log);
      const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
      const traffic = await monitorTraffic(page, responses, true);
      const messages: string[] = [];
      page.on("console", (message) => messages.push(message.text()));
      page.on("pageerror", (error) => messages.push(error.message));
      await page.clock.install();
      await unlockHome(page);
      await expect(page.locator(".key-guide:enabled")).toBeAttached();
      await page.goto("/show/3111");
      await button(page, "Settings").click();
      await button(page, "Connect Real-Debrid").click();
      await expect(button(page, "Disconnect")).toBeVisible();
      await page.keyboard.press("Escape");
      await button(page, "Find a stream for S01E02").click();
      await page.getByLabel(/permission to copy and play/).check();
      expect(calls()).toEqual(["user", "list"]);
      await button(page, "Prepare & play").click();

      const refused = ["user", "list", "list", "refused add"];
      await expect.poll(calls).toEqual(refused);
      const sheet = page.getByRole("dialog", { name: /S01E02 · Sky Courier · The Old Hangar/ });
      await expect(sheet.getByRole("status")).toContainText("before reconnecting");
      const reason = await sheet.getByRole("status").innerText();
      await expect(button(page, "Retry")).toHaveCount(0);
      await expect(button(page, "Prepare & play")).toHaveCount(0);
      await traffic.check();
      // Pass two normal polling intervals before opening the service listings.
      await page.clock.fastForward(6000);
      await button(page, "Where to watch").click();
      const listings = page.getByRole("dialog", { name: "Where to watch S01E02" });
      await expect(listings).toContainText("The Old Hangar");
      await expect(listings.getByRole("button", { name: /stream|Play S01E02/ })).toHaveCount(0);
      expect(calls()).toEqual(refused);
      expect(traffic.ranges).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM playback_progress").all()).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM watch_state").all()).toEqual([]);
      expectPrivate(JSON.stringify(db.prepare("SELECT key, value FROM kv").all()));
      expectPrivate(messages.join("\n"));
      await traffic.check();
      expect(reason).toContain("Real-Debrid refused this file.");
    },
    { responses, matroska: true, prepare: "refused" },
  );
});

async function openRemoteEpisode(page: Page, action: string | RegExp) {
  await button(page, action).click();
  const permission = page.getByLabel(/permission to play/);
  await expect(permission).not.toBeChecked();
  await expect(button(page, "Play")).toBeDisabled();
  await permission.check();
  await button(page, "Play").click();
  await expect(
    page.getByRole("heading", { name: "S01E02 · Sky Courier · The Old Hangar", exact: true }),
  ).toBeVisible();
  const video = episodeVideo(page);
  await expect(video).toHaveJSProperty("currentSrc", remoteFixture.download);
  await expect(video).toHaveJSProperty("paused", true);
}

test("Search opens the library guide for remote playback, resume, completion and correction", () =>
  watchFromSearch(false));

test("a Matroska episode matched by its title and release suffix plays and resumes natively", () =>
  watchFromSearch(true));

async function watchFromSearch(matroska: boolean) {
  const responses: string[] = [];
  await withHostedServer(
    async (page, db) => {
      seedCinema(db);
      const traffic = await monitorTraffic(page, responses, matroska);
      await unlockHome(page);
      await expect(page.locator(".key-guide:enabled")).toBeAttached();
      await page.getByRole("link", { name: "Search", exact: true }).click();
      await page.getByRole("searchbox", { name: "Search shows and commands" }).fill("Sky Courier");
      await page.getByRole("link", { name: /Sky Courier.*In library/ }).click();
      await expect(page).toHaveURL(hosted + "/show/3111");
      const first = button(page, "Mark S01E01 watched");
      const second = button(page, "Mark S01E02 watched");
      await expect(first).toBeVisible();
      await expect(second).toBeVisible();
      await button(page, "Settings").click();
      await button(page, "Connect Real-Debrid").click();
      await expect(button(page, "Disconnect")).toBeVisible();
      await page.keyboard.press("Escape");

      const watched = db.prepare("SELECT episode_id FROM watch_state WHERE watched=1").pluck();
      await openRemoteEpisode(page, "Find a stream for S01E02");
      const release = remoteRelease(matroska);
      expect(responses.some((reply) => reply.includes(release.filename))).toBe(true);
      const video = episodeVideo(page);
      const time = () => video.evaluate((element: HTMLVideoElement) => element.currentTime);
      await button(page, "Play").click();
      await expect.poll(time).toBeGreaterThan(1);
      await expect
        .poll(() =>
          video.evaluate((element: HTMLVideoElement) => {
            const quality = element.getVideoPlaybackQuality();
            return quality.totalVideoFrames - quality.droppedVideoFrames;
          }),
        )
        .toBeGreaterThan(1);
      await button(page, "Pause").click();
      await expect(video).toHaveJSProperty("paused", true);
      const paused = await time();
      await page.keyboard.press("Escape");
      await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
      await expect
        .poll(() =>
          db.prepare("SELECT position FROM playback_progress WHERE episode_id=31112").pluck().get(),
        )
        .toBeCloseTo(paused, 1);
      expect(watched.all()).toEqual([]);

      await openRemoteEpisode(page, /^Resume S01E02 at 00:0/);
      await expect.poll(time).toBeCloseTo(paused, 1);
      await button(page, "Play").click();
      await expect
        .poll(() =>
          video.evaluate((element: HTMLVideoElement) =>
            element.played.length ? element.played.start(0) : -1,
          ),
        )
        .toBeCloseTo(paused, 1);
      const receipt = page
        .getByRole("status")
        .filter({ hasText: /^S01E02 marked watched\s*Undo$/ });
      await expect(receipt).toBeVisible({
        timeout: 9000,
      });
      expect(watched.all()).toEqual([31112]);
      await receipt.getByRole("button", { name: "Undo" }).click();
      await expect(button(page, "Undo")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(second).toBeEnabled();
      await expect(button(page, /^Resume S01E02/)).toHaveCount(0);
      expect(watched.all()).toEqual([]);

      await second.click();
      const correct = button(page, "Mark S01E02 unwatched");
      await expect(correct).toBeEnabled();
      await expect.poll(() => watched.all()).toEqual([31112]);
      await correct.click();
      await expect(second).toBeEnabled();
      await expect.poll(() => watched.all()).toEqual([]);
      await expect(first).toBeEnabled();
      expect(
        db.prepare("SELECT episode_id FROM playback_progress WHERE episode_id=31111").all(),
      ).toEqual([]);
      expect(db.prepare("SELECT key FROM kv WHERE key GLOB 'research/event/*'").all()).toEqual([]);
      expect(traffic.ranges).toEqual(["bytes=0-", "bytes=0-"]);
      const launch = ["list", "info", ...deliveryCalls];
      const log = readFileSync(join(dirname(db.name), remoteFixture.log), "utf8");
      expect(log.split("\n").filter(Boolean)).toEqual(["user", ...launch, ...launch]);
      await traffic.check();
    },
    { responses, matroska },
  );
}
