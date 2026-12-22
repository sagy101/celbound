import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { deferred } from "../../lib/deferred";
import { checkUpdates } from "./check.server";
import { readServerVersion } from "../../integrations/health";

const rc9 = "v1.0.0-rc.9";
const rc10 = "v1.0.0-rc.10";
const manual = { channel: "rc", mode: "manual" } as const;
const daily = { channel: "rc", mode: "daily" } as const;
const day = 86_400_000;
const base = "https://github.com/sagy101/celbound/releases/tag/";

function release(tag: string) {
  return {
    tag_name: tag,
    html_url: base + tag,
    published_at: "2026-10-13T00:00:00Z",
    draft: false,
    prerelease: tag.includes("-rc."),
    body: "Review migrations.",
  };
}

function setup() {
  vi.useFakeTimers({ toFake: ["Date"] });
  const request = vi.fn<typeof fetch>(() => Promise.resolve(Response.json([release(rc10)])));
  vi.stubGlobal("fetch", request);
  const dir = mkdtempSync(join(tmpdir(), "celbound-updates-"));
  const db = openDatabase(dir);
  onTestFinished(() => {
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db, request };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("checks for stale tabs on this server alone and refuses failed health probes", async () => {
  const { request } = setup();
  request.mockResolvedValueOnce(Response.json({ status: "ok", version: "custom build" }));
  await expect(readServerVersion()).resolves.toBe("custom build");
  const signal = request.mock.calls[0]?.[1]?.signal;
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(request).toHaveBeenCalledWith("/health", {
    cache: "no-store",
    redirect: "error",
    signal,
  });
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(readServerVersion()).rejects.toThrow();
  await expect(readServerVersion()).rejects.toThrow();
});

it("does not contact GitHub for development and custom server labels", async () => {
  const { db, request } = setup();
  for (const current of ["dev", "0.0.0", "custom", "deadbeef", "v1.0.0-private"]) {
    expect(await checkUpdates(manual, db, current)).toEqual({
      current,
      release: null,
      status: "unknown",
    });
  }
  expect(request).not.toHaveBeenCalled();
});

it("sends only a fixed public request shared across channels, users and restarts", async () => {
  const { db, dir, request } = setup();
  expect(await checkUpdates(daily, db, rc9)).toEqual({
    current: rc9,
    status: "available",
    release: { tag: rc10, url: base + rc10, notes: "Review migrations." },
  });
  const signal = request.mock.calls[0]?.[1]?.signal;
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(request).toHaveBeenCalledWith(
    "https://api.github.com/repos/sagy101/celbound/releases?per_page=100",
    {
      headers: { Accept: "application/vnd.github+json" },
      redirect: "error",
      signal,
    },
  );
  vi.setSystemTime(Date.now() + day - 1);
  const second = openDatabase(dir);
  try {
    expect((await checkUpdates({ ...daily, channel: "stable" }, second, rc9)).status).toBe(
      "current",
    );
    expect((await checkUpdates(daily, second, rc10)).status).toBe("current");
  } finally {
    second.$client.close();
  }
  expect(request).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 1);
  await checkUpdates(daily, db, rc9);
  expect(request).toHaveBeenCalledTimes(2);
});

it("ignores drafts, unpublished releases, unrelated tags, mismatched channels and untrusted links", async () => {
  const { db, request } = setup();
  request.mockResolvedValueOnce(
    Response.json([
      { ...release("v2.0.0"), draft: true },
      { ...release("v3.0.0"), published_at: null },
      release("v4.0.0-beta.1"),
      { ...release("v5.0.0"), prerelease: true },
      { ...release("v6.0.0-rc.1"), prerelease: false },
      { ...release("v7.0.0"), html_url: "https://github.com.evil.example/redir" },
      { ...release("v8.0.0"), html_url: base + "v8.0.0?track=true" },
      { ...release(rc10), body: null },
    ]),
  );
  expect((await checkUpdates(manual, db, rc9)).release).toEqual({
    tag: rc10,
    url: base + rc10,
    notes: "",
  });
});

it("coalesces simultaneous requests without mixing channels", async () => {
  const { db, request } = setup();
  const pending = deferred<Response>();
  request.mockReturnValueOnce(pending.promise);
  const first = checkUpdates(daily, db, rc9);
  const second = checkUpdates({ ...manual, channel: "stable" }, db, rc9);
  pending.resolve(Response.json([release(rc10)]));
  expect((await first).status).toBe("available");
  expect((await second).status).toBe("current");
  expect(request).toHaveBeenCalledTimes(1);
});

it("limits retries after network errors, invalid JSON and rate limits, then recovers", async () => {
  const { db, request } = setup();
  request
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(new Response("Bad JSON"))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ wrong: true }));
  for (let count = 1; count <= 4; count++) {
    expect((await checkUpdates(manual, db, rc9)).status).toBe("unavailable");
    vi.setSystemTime(Date.now() + 59_999);
    expect((await checkUpdates(manual, db, rc9)).status).toBe("unavailable");
    expect(request).toHaveBeenCalledTimes(count);
    vi.setSystemTime(Date.now() + 1);
  }
  expect((await checkUpdates(daily, db, rc9)).status).toBe("unavailable");
  expect((await checkUpdates(manual, db, rc9)).status).toBe("available");
  expect(request).toHaveBeenCalledTimes(5);
});
