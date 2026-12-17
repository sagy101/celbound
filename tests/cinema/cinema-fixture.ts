import { expect } from "@playwright/test";
import { unlockHome, type testDatabase } from "../e2e/app-fixture";
import { readFile } from "node:fs/promises";
import type { Page, Route } from "@playwright/test";
import type { VideoCandidate } from "../../src/lib/cinema";

const api = "https://api.real-debrid.com/rest/1.0/";
const original = {
  id: "test",
  hash: "a".repeat(40),
  filename: "Sky Courier 2024 S01E02.webm",
  link: "https://real-debrid.com/d/fixture",
  download: "https://fixture.download.real-debrid.com/video",
};
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, range",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "Content-Range, X-Total-Count",
};

// Only the EBML header changes. The tiny VP9 segment is identical in both containers.
function matroska(source: Buffer) {
  const docType = source.indexOf("webm");
  expect(docType).toBe(24);
  const bytes = Buffer.concat([
    source.subarray(0, docType),
    Buffer.from("matroska"),
    source.subarray(docType + 4),
  ]);
  bytes[4] = 0xa3; // EBML header payload grows from 31 to 35 bytes.
  bytes[docType - 1] = 0x88; // DocType length grows from 4 to 8.
  bytes[docType + 11] = 4; // Matroska DocTypeVersion.
  return bytes;
}

function video(route: Route, bytes: Buffer, ranges: string[], contentType: string) {
  const headers = { "Accept-Ranges": "bytes", "Content-Type": contentType };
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

// Discovery is server-side. Each fictional stream must name an exact indexed file.
type Release = typeof original;
export async function cinemaFixture(
  page: Page,
  token = "fictional-personal-token",
  releases: readonly [Release, ...Release[]] = [original],
) {
  const webm = await readFile("src/features/cinema/player/fixture.webm");
  const mkv = releases[0].filename.endsWith(".mkv");
  const bytes = mkv ? matroska(webm) : webm;
  const candidate: VideoCandidate = {
    hash: releases[0].hash,
    filename: releases[0].filename,
    fileIndex: 0,
    bytes: bytes.length,
    observedAt: null,
    seeders: null,
  };
  const items = releases.map(({ id, hash }) => ({ id, hash, status: "downloaded" }));
  const calls: string[] = [];
  const ranges: string[] = [];
  await page.route(/^https?:\/\/(?:[a-z0-9-]+\.)*real-debrid\.com[:/]/i, async (route) => {
    const req = route.request();
    const url = req.url();
    if (releases.some((release) => url === release.download)) {
      expect(req.method()).toBe("GET");
      expect(req.resourceType()).toBe("media");
      expect(req.frame().url()).toBe(new URL("/cinema-screen", page.url()).href);
      const headers = Object.keys(await req.allHeaders());
      expect(
        headers.filter((key) =>
          ["cookie", "referer", "authorization", "x-cinema-tab"].includes(key),
        ),
      ).toEqual([]);
      return video(route, bytes, ranges, mkv ? "video/x-matroska" : "video/webm");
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
        return route.fulfill({
          headers: { ...cors, "X-Total-Count": String(items.length) },
          json: items,
        });
      const release = releases.find(({ id }) => path === "torrents/info/" + id);
      if (release) {
        const { id, hash, filename, link } = release;
        const file = { id: 1, path: "/" + filename, bytes: bytes.length, selected: 1 };
        return route.fulfill({
          headers: cors,
          json: { id, hash, status: "downloaded", files: [file], links: [link], progress: 100 },
        });
      }
    }
    if (req.method() === "POST" && path === "unrestrict/link") {
      const release = releases.find(
        ({ link }) => req.postData() === new URLSearchParams([["link", link]]).toString(),
      );
      if (release)
        return route.fulfill({
          headers: cors,
          json: { filename: release.filename, filesize: bytes.length, download: release.download },
        });
    }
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
  await expect(button(page, "Disconnect")).toBeVisible();
  return fixture;
}
