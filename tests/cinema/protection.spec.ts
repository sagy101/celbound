import { expect, test, type Page, type Route } from "@playwright/test";
import { testDatabase } from "../e2e/app-fixture";
import { button, connectCinema, seedCinema } from "./cinema-fixture";

test.use({ reducedMotion: "reduce" });

const download = "https://fixture.download.real-debrid.com/video";
const blocked = "https://sibling.download.real-debrid.com/episode.webm";

async function openChoice(page: Page, baseURL: string | undefined, directory = false) {
  const writes: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.hostname === "api.real-debrid.com")
      writes.push(url.pathname);
  });
  const fixture = await connectCinema(page, baseURL);
  await page.keyboard.press("Escape");
  if (directory) {
    await button(page, "Where to watch Sky Courier · Season 1").click();
    await page
      .getByRole("combobox", { name: "Episode", exact: true })
      .selectOption({ label: "02" });
  }
  const scope = directory ? page.getByRole("dialog", { name: "Sky Courier · Season 1" }) : page;
  await scope.getByRole("button", { name: "Find a stream for S01E02", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /S01E02/ })).toContainText("The Old Hangar");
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
    await expect(page.locator("iframe.cinema-media, video")).toHaveCount(0);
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

async function holdNativeVideo(page: Page, baseURL: string | undefined, directory = false) {
  const { writes, fixture } = await openChoice(page, baseURL, directory);
  const media: Route[] = [];
  const samples: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.postData()?.includes('"sample"'))
      samples.push(request.url());
  });
  await page.route(download, (route) => {
    if (route.request().resourceType() !== "media") return route.fallback();
    media.push(route);
  });
  await button(page, "Play").click();
  await expect.poll(() => media.length).toBe(1);
  const [opening] = media;
  if (!opening) throw Error("Expected a native media request");
  expect(writes).toEqual(["/rest/1.0/unrestrict/link"]);
  expect(fixture.ranges).toEqual([]);
  expect(opening.request().method()).toBe("GET");
  expect(opening.request().frame().url()).toBe(new URL("/cinema-screen", page.url()).href);
  await expect(page.frameLocator("iframe.cinema-media").locator("video")).toBeAttached();
  return {
    opening,
    fixture,
    expectStopped: async (db: ReturnType<typeof testDatabase>) => {
      await expect(button(page, "Mark S01E02 watched")).toBeEnabled();
      await expect(page.locator("iframe.cinema-media, video")).toHaveCount(0);
      await expect(button(page, /^(Find a stream for|Play|Replay|Resume) S01/)).toHaveCount(0);
      expect(writes).toEqual(["/rest/1.0/unrestrict/link"]);
      expect(fixture.ranges).toEqual([]);
      expect(samples).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM playback_progress").all()).toEqual([]);
      expect(db.prepare("SELECT episode_id FROM watch_state").all()).toEqual([]);
    },
  };
}

async function dismissWarning(page: Page) {
  const warning = page.getByRole("alert").filter({ hasText: /check your Real-Debrid account/i });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Dismiss" }).click();
  await expect(warning).toHaveCount(0);
}

test("native video blocks a sibling delivery redirect and locks playback until reconnect", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    // Chromium emits a synthetic request event even for a CSP-blocked redirect.
    // Fetch intercepts only redirects that actually reach the network stack.
    const network = await page.context().newCDPSession(page);
    const external: string[] = [];
    network.on("Fetch.requestPaused", ({ requestId, request }) => {
      external.push(request.url);
      void network.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
    });
    await network.send("Fetch.enable", { patterns: [{ urlPattern: blocked }] });
    const { opening, fixture, expectStopped } = await holdNativeVideo(page, baseURL);
    await opening.fulfill({ status: 302, headers: { Location: blocked } });
    await expect(page.getByRole("alert")).toContainText("Can’t play this episode");
    expect(external).toEqual([]);
    await expect.poll(() => opening.request().failure()?.errorText).toBe("csp");
    await expect(button(page, "Retry")).toHaveCount(0);
    await button(page, "Where to watch").click();
    const directory = page.getByRole("dialog", { name: "Where to watch S01E02" });
    await expect(directory).toContainText("The Old Hangar");
    await expect(directory).not.toContainText("Departure");
    await expect(directory.getByRole("button", { name: /stream|Play S01E02/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await dismissWarning(page);
    await expectStopped(db);
    await expect(page.getByRole("heading", { name: "The Old Hangar", exact: true })).toBeFocused();
    await button(page, "Settings").click();
    await button(page, "Disconnect").click();
    await page.getByLabel("Real-Debrid API token").fill(fixture.token);
    await button(page, "Connect Real-Debrid").click();
    await expect(button(page, "Disconnect")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button(page, "Find a stream for S01E02")).toBeEnabled();
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("missing COEP on the screen HEAD stops playback before generating a link", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { writes, fixture } = await openChoice(page, baseURL);
    const checks: { status: number; policy: string | undefined }[] = [];
    await page.route("/cinema-screen", async (route) => {
      if (route.request().method() !== "HEAD") return route.fallback();
      const response = await route.fetch({ maxRedirects: 0 });
      const headers = response.headers();
      checks.push({ status: response.status(), policy: headers["cross-origin-embedder-policy"] });
      delete headers["cross-origin-embedder-policy"];
      return route.fulfill({ response, headers });
    });
    await button(page, "Play").click();
    await expect.poll(() => checks.length + writes.length).toBeGreaterThan(0);
    expect(writes).toEqual([]);
    expect(checks).toEqual([{ status: 200, policy: "credentialless" }]);
    await expect(page.getByRole("dialog").getByRole("status")).toContainText(
      "Couldn’t open this episode",
    );
    await expect(button(page, "Retry")).toBeEnabled();
    await expect(button(page, "Where to watch")).toBeEnabled();
    expect(writes).toEqual([]);
    expect(fixture.ranges).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("an invalid screen document after a good HEAD stops playback before generating a link", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { writes, fixture } = await openChoice(page, baseURL);
    const checks: string[] = [];
    await page.route("/cinema-screen", async (route) => {
      const request = route.request();
      const response = await route.fetch({ maxRedirects: 0 });
      const policy = response.headers()["cross-origin-embedder-policy"];
      if (response.status() === 200 && policy === "credentialless") checks.push(request.method());
      if (request.method() !== "GET") return route.fulfill({ response });
      const html = await response.text();
      const body = html.replace('data-cinema-screen="1"', 'data-cinema-screen="0"');
      if (body !== html) checks.push(request.resourceType());
      return route.fulfill({ response, body });
    });
    await button(page, "Play").click();
    await expect.poll(() => checks.length === 3 || writes.length > 0).toBe(true);
    expect(writes).toEqual([]);
    expect(checks).toEqual(["HEAD", "GET", "document"]);
    await expect(page.getByRole("dialog").getByRole("status")).toContainText(
      "Couldn’t open this episode",
    );
    await expect(button(page, "Retry")).toBeEnabled();
    await expect(button(page, "Where to watch")).toBeEnabled();
    await expect(page.locator("iframe.cinema-media")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(fixture.ranges).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("Escape during native video loading warns and locks playback", async ({ page, baseURL }) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { opening, expectStopped } = await holdNativeVideo(page, baseURL);
    await page.keyboard.press("Escape");
    await opening.abort("aborted");
    await dismissWarning(page);
    await expectStopped(db);
    await expect(page.getByRole("heading", { name: "The Old Hangar", exact: true })).toBeFocused();
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("Escape during native video loading from the directory keeps the warning and episode accessible", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { opening, expectStopped } = await holdNativeVideo(page, baseURL, true);
    await page.keyboard.press("Escape");
    await opening.abort("aborted");
    const directory = page.getByRole("dialog", { name: "Sky Courier · Season 1" });
    await expect(directory.getByRole("alert")).toContainText(/check your Real-Debrid account/i);
    await dismissWarning(page);
    await expect(directory.getByRole("button", { name: "Close" })).toBeFocused();
    await expect(directory).toContainText("The Old Hangar");
    await page.keyboard.press("Escape");
    await expectStopped(db);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("reloading the screen during the final provider read prevents link creation", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    const { writes, fixture } = await openChoice(page, baseURL);
    const pending: Route[] = [];
    await page.route("https://api.real-debrid.com/rest/1.0/torrents/info/test", (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      pending.push(route);
    });
    await button(page, "Play").click();
    await expect.poll(() => pending.length).toBe(1);
    const [read] = pending;
    if (!read) throw Error("Missing final provider read");
    const screen = page.locator("iframe.cinema-media");
    await expect(screen).toBeAttached();
    const target = new URL("/cinema-screen", page.url()).href;
    await Promise.all([
      page.waitForEvent("framenavigated", (frame) => frame.url() === target),
      screen.evaluate((frame: HTMLIFrameElement) => {
        if (!frame.contentWindow) throw Error("Missing screen");
        frame.contentWindow.location.reload();
      }),
    ]);
    expect(writes).toEqual([]);
    await read.fallback();
    await expect(screen).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(fixture.ranges).toEqual([]);
    expect(db.prepare("SELECT episode_id FROM playback_session").all()).toEqual([]);
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});

test("the open directory keeps earned Undo after closing a player and a failed replay", async ({
  page,
  baseURL,
}) => {
  const db = testDatabase();
  try {
    seedCinema(db);
    await openChoice(page, baseURL, true);
    await button(page, "Play").click();
    const player = page.locator("dialog.cinema-player");
    await player.getByRole("button", { name: "Play", exact: true }).click();
    await expect(player.getByRole("button", { name: "Undo" })).toBeVisible({ timeout: 9000 });
    await page.keyboard.press("Escape");
    const directory = page.getByRole("dialog", { name: "Sky Courier · Season 1" });
    await expect(directory).toBeVisible();
    const undo = directory.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await undo.click({ trial: true });

    await directory.getByRole("button", { name: /^(?:Play|Replay) S01E02$/ }).click();
    await page.getByLabel(/permission to play/).check();
    await page.route("**/unrestrict/link", (route) => route.abort("failed"));
    await button(page, "Play").click();
    await expect(page.getByRole("dialog", { name: /S01E02/ })).toContainText("Don’t retry");
    await page.keyboard.press("Escape");
    await expect(directory.getByRole("button", { name: "Close" })).toBeFocused();
    await undo.click();
    await expect(directory).toContainText("Watch history restored");
  } finally {
    db.exec("DELETE FROM show WHERE tmdb_id=3111");
    db.close();
  }
});
