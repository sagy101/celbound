import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { expect, test, type Page, type Request } from "@playwright/test";
import { testDatabase, unlockHome } from "../e2e/app-fixture";
import { button, connectCinema, seedCinema } from "./cinema-fixture";

test.use({ reducedMotion: "reduce" });

async function expectTracker(page: Page) {
  await expect(button(page, "Mark S01E02 watched")).toBeVisible();
  await expect(button(page, /^(Find a stream for|Play|Replay|Resume) S01/)).toHaveCount(0);
  await expect(page.locator("video, iframe.cinema-media")).toHaveCount(0);
  await button(page, "Settings").click();
  await expect(page.getByLabel("Real-Debrid API token")).toHaveValue("");
  await expect(button(page, "Connect Real-Debrid")).toBeVisible();
  await expect(button(page, "Test player")).toBeVisible();
  await expect(button(page, "Disconnect")).toHaveCount(0);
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

// Interception reports cookies before Chromium applies credentialless. Check a receiver on
// another loopback port, with a fresh context so the application login never reaches it.
test("the screen policies remove cookies and referrers from native media on the wire", async ({
  page,
  browser,
  baseURL,
}) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") throw Error("Expected local app");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
  );
  await unlockHome(page);
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  const screen = await page.request.get("/cinema-screen", { maxRedirects: 0 });
  expect(screen.status()).toBe(200);
  const headers = screen.headers();
  const privacy = Object.fromEntries(
    Object.entries(headers).filter(([key]) =>
      ["cross-origin-embedder-policy", "referrer-policy"].includes(key),
    ),
  );

  const { receiver, received, split } = await rangeReceiver();
  const frame = (path: string) =>
    '<iframe sandbox="allow-same-origin" referrerpolicy="no-referrer" src="/' +
    path +
    '"></iframe>';
  const host = createServer((request, response) => {
    response.writeHead(200, {
      "Content-Type": "text/html",
      ...(request.url === "/protected" ? privacy : {}),
    });
    response.end(request.url === "/" ? frame("control") + frame("protected") : "<body></body>");
  });
  const probe = await browser.newPage({ serviceWorkers: "block" });
  try {
    const media = (await loopback(receiver)) + "/video";
    await probe.goto(await loopback(host));
    for (const path of ["control", "protected"]) {
      const control = path === "control";
      const url = media + "/" + path;
      await probe.context().clearCookies();
      await probe.context().addCookies([{ url, name: "fictional", value: "cookie" }]);
      const body = probe.frameLocator('iframe[src="/' + path + '"]').locator("body");
      await body.evaluate((element, src) => {
        const video = document.createElement("video");
        video.preload = "auto";
        video.src = src;
        element.append(video);
      }, url);
      await expect(body.locator("video")).toHaveJSProperty("readyState", 4);
      const sent = control ? ["cookie", "referer"] : [];
      expect(received.splice(0)).toEqual([
        { range: "bytes=0-", sent, marker: false },
        { range: "bytes=" + String(split) + "-", sent, marker: control },
      ]);
      const stored = await probe.context().cookies(url);
      expect(stored.some(({ name }) => name === "marker")).toBe(control);
    }
  } finally {
    await probe.close();
    host.close();
    receiver.close();
  }
});

async function loopback(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Expected loopback port");
  return "http://127.0.0.1:" + String(address.port);
}

// Return only the first half of the WebM so Chromium needs a second Range request.
async function rangeReceiver() {
  const bytes = await readFile("src/features/cinema/player/fixture.webm");
  const split = Math.floor(bytes.length / 2);
  const received: { range: string | undefined; sent: string[]; marker: boolean }[] = [];
  const receiver = createServer(({ headers }, response) => {
    const { range, cookie } = headers;
    const sent = Object.keys(headers)
      .filter((name) => ["cookie", "referer", "authorization"].includes(name))
      .sort();
    received.push({ range, sent, marker: cookie?.includes("marker=1") === true });
    const start = range === "bytes=0-" ? 0 : split;
    const end = start ? bytes.length : split;
    response.writeHead(206, {
      "Accept-Ranges": "bytes",
      "Content-Type": "video/webm",
      "Content-Length": end - start,
      "Content-Range": `bytes ${String(start)}-${String(end - 1)}/${String(bytes.length)}`,
      "Set-Cookie": "marker=1; Path=/; SameSite=Lax",
    });
    response.end(bytes.subarray(start, end));
  });
  return { receiver, received, split };
}
