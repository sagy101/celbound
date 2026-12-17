import { expect } from "@playwright/test";
import { unlockHome, type testDatabase } from "../e2e/app-fixture";
import { readFile } from "node:fs/promises";
import type { Page, Route } from "@playwright/test";
import type { VideoCandidate } from "../../src/lib/cinema";

const token = "fictional-personal-token";
const api = "https://api.real-debrid.com/rest/1.0/";
const link = "https://real-debrid.com/d/fixture";
const download = "https://fixture.download.real-debrid.com/video";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, range",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "Content-Range, X-Total-Count",
};

function video(route: Route, bytes: Buffer, ranges: string[]) {
  const headers = { "Accept-Ranges": "bytes", "Content-Type": "video/webm" };
  const range = route.request().headers().range;
  if (!range) return route.fulfill({ headers, body: bytes });
  ranges.push(range);
  const parsed = /^bytes=(\d+)-(\d*)$/.exec(range);
  const start = Number(parsed?.[1]);
  const last = bytes.length - 1;
  const end = parsed?.[2] ? Math.min(last, Number(parsed[2])) : last;
  if (!parsed || start > end)
    return route.fulfill({
      status: 416,
      headers: { ...headers, "Content-Range": "bytes */" + String(bytes.length) },
    });
  return route.fulfill({
    status: 206,
    headers: {
      ...headers,
      "Content-Range": `bytes ${String(start)}-${String(end)}/${String(bytes.length)}`,
    },
    body: bytes.subarray(start, end + 1),
  });
}

// Discovery is server-side. Its fictional stream must name this exact indexed file.
async function cinemaFixture(page: Page) {
  const bytes = await readFile("src/features/cinema/player/fixture.webm");
  const candidate: VideoCandidate = {
    hash: "a".repeat(40),
    filename: "Sky Courier 2024 S01E02.webm",
    fileIndex: 0,
    bytes: bytes.length,
    observedAt: null,
    seeders: null,
  };
  const item = { id: "test", hash: candidate.hash, status: "downloaded" };
  const file = { id: 1, path: "/" + candidate.filename, bytes: bytes.length, selected: 1 };
  const calls: string[] = [];
  const ranges: string[] = [];
  await page.route(/^https?:\/\/(?:[a-z0-9-]+\.)*real-debrid\.com[:/]/i, async (route) => {
    const req = route.request();
    const url = req.url();
    if (url === download) {
      expect(req.method()).toBe("GET");
      expect(req.resourceType()).toBe("media");
      expect(req.frame().url()).toBe(new URL("/cinema-screen", page.url()).href);
      const headers = Object.keys(await req.allHeaders());
      expect(
        headers.filter((key) =>
          ["cookie", "referer", "authorization", "x-cinema-tab"].includes(key),
        ),
      ).toEqual([]);
      return video(route, bytes, ranges);
    }
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const auth = req.headers().authorization;
    if (!url.startsWith(api)) return route.abort();
    const path = url.slice(api.length);
    calls.push(path);
    if (auth !== "Bearer " + token) return route.fulfill({ status: 401, headers: cors });
    if (req.method() === "GET") {
      if (path === "user")
        return route.fulfill({ headers: cors, json: { type: "premium", premium: 7200 } });
      if (path === "torrents?limit=5000")
        return route.fulfill({ headers: { ...cors, "X-Total-Count": "1" }, json: [item] });
      if (path === "torrents/info/test")
        return route.fulfill({
          headers: cors,
          json: { ...item, files: [file], links: [link], progress: 100 },
        });
    }
    if (
      req.method() === "POST" &&
      path === "unrestrict/link" &&
      req.postData() === new URLSearchParams([["link", link]]).toString()
    )
      return route.fulfill({
        headers: cors,
        json: { filename: candidate.filename, filesize: bytes.length, download },
      });
    return route.abort();
  });
  return { token, candidate, calls, ranges };
}

export function seedCinema(db: ReturnType<typeof testDatabase>) {
  db.exec(`INSERT INTO show VALUES(3111,'Sky Courier','Sky Courier','A flight.',NULL,NULL,'Ended','2024-03-01','["Adventure"]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
 INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES (31111,3111,1,1,'Departure','2024-03-01'),(31112,3111,1,2,'The Old Hangar','2024-03-08')`);
}

export function episodeVideo(page: Page) {
  return page.frameLocator("iframe.cinema-media").locator("video");
}

export function button(page: Page, name: string | RegExp) {
  return page.getByRole("button", { name, exact: true });
}
export async function connectCinema(page: Page, baseURL: string | undefined) {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
  );
  const fixture = await cinemaFixture(page);
  await unlockHome(page);
  await expect(page.locator(".key-guide:enabled")).toBeAttached();
  await page.goto("/show/3111");
  await expect(button(page, "Mark S01E01 watched")).toBeVisible();
  await expect(button(page, "Find a stream for S01E02")).toHaveCount(0);
  await button(page, "Settings").click();
  expect(fixture.calls).toEqual([]);
  await page.getByLabel("Real-Debrid API token").fill(fixture.token);
  await button(page, "Connect Real-Debrid").click();
  await expect(button(page, "Test player")).toBeVisible();
  return fixture;
}
