import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { connectRemoteDebrid } from "./remote.server";
import { authorize } from "./transport";

const token = "fictional-remote";
const candidate = {
  hash: "b".repeat(40),
  filename: "Lantern Post S01E02.mp4",
  fileIndex: 0,
  bytes: 123456,
  seeders: 12,
  observedAt: 100000,
};
const row = { id: "ready", hash: candidate.hash, status: "downloaded" };
const file = { id: 1, path: "/" + candidate.filename, bytes: candidate.bytes, selected: 1 };
const link = "https://real-debrid.com/d/fixture";
const details = { ...row, files: [file], links: [link], progress: 100 };
const media = {
  filename: candidate.filename,
  filesize: candidate.bytes,
  download: "https://fixture.download.real-debrid.com/video",
};
const root = "https://api.real-debrid.com/rest/1.0/";
const request = vi.fn<typeof fetch>();
const signal = new AbortController().signal;

beforeEach(() => {
  vi.useFakeTimers({ now: candidate.observedAt });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  request.mockReset();
});

function connect() {
  request.mockResolvedValueOnce(Response.json({ type: "premium", premium: 7200 }));
  return connectRemoteDebrid(token, signal);
}

function ready() {
  request.mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json(details));
}

it("rechecks a ready file and requests Remote Traffic on every link without fetching media", async () => {
  const client = await connect();
  ready();
  expect(await client.readyChoices([candidate], signal)).toEqual([candidate]);
  for (let n = 0; n < 2; n++) {
    ready();
    request.mockResolvedValueOnce(Response.json(media));
    await expect(client.deliver(candidate, signal)).resolves.toMatchObject({
      url: media.download,
      bytes: candidate.bytes,
    });
  }
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    root + "user",
    root + "torrents?limit=5000",
    root + "torrents/info/ready",
    root + "torrents?limit=5000",
    root + "torrents/info/ready",
    root + "unrestrict/link",
    root + "torrents?limit=5000",
    root + "torrents/info/ready",
    root + "unrestrict/link",
  ]);
  for (const [url, options] of request.mock.calls) {
    expect(options).toMatchObject({
      headers: { Authorization: "Bearer " + token },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (url === root + "unrestrict/link") {
      expect(options?.method).toBe("POST");
      if (!(options?.body instanceof URLSearchParams)) throw Error("Expected form body");
      expect([...options.body]).toEqual([
        ["link", link],
        ["remote", "1"],
      ]);
    } else expect(options?.body).toBeUndefined();
  }
  expect(JSON.stringify(client)).not.toContain(token);
  client.disconnect();
});

it("refuses the server client in a secure browser", async () => {
  vi.stubGlobal("window", { isSecureContext: true, location: new URL("https://app.example") });
  await expect(connectRemoteDebrid(token, signal)).rejects.toMatchObject({ code: "unsupported" });
  expect(request).not.toHaveBeenCalled();
});

it("rejects invalid setup and redacts profile failures without retrying", async () => {
  await expect(connectRemoteDebrid("", signal)).rejects.toMatchObject({ code: "authorization" });
  await expect(connectRemoteDebrid(token, AbortSignal.abort())).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValueOnce(new Error(token));
  await expect(connectRemoteDebrid(token, signal)).rejects.toMatchObject({
    code: "unavailable",
    message: "unavailable",
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("never prepares a transfer, including with consent and a healthy candidate", async () => {
  const client = await connect();
  await expect(client.prepare(candidate, signal, true)).rejects.toMatchObject({
    code: "unsupported",
  });
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.json([{ ...row, status: "queued" }]));
  await expect(client.deliver(candidate, signal)).rejects.toMatchObject({ code: "unsafe" });
  expect(request).toHaveBeenCalledTimes(2);
  client.disconnect();
});

it("refuses unexpected transfer identifiers and link origins before issuance", async () => {
  const client = await connect();
  request.mockResolvedValueOnce(Response.json([{ ...row, id: "../other" }]));
  await expect(client.ready([candidate], signal)).rejects.toMatchObject({ code: "unavailable" });
  request
    .mockResolvedValueOnce(Response.json([row]))
    .mockResolvedValueOnce(Response.json({ ...details, links: ["https://other.example/fixture"] }));
  await expect(client.deliver(candidate, signal)).rejects.toMatchObject({ code: "unsafe" });
  expect(request).toHaveBeenCalledTimes(4);
  expect(request.mock.calls.every(([, options]) => !options?.body)).toBe(true);
  client.disconnect();
});

it("limits the remote transport to inventory reads and a single validated link field", async () => {
  request.mockResolvedValueOnce(Response.json({ type: "premium", premium: 7200 }));
  const session = await authorize(token, signal, "remote");
  const denied: [string, Record<string, string> | undefined][] = [
    ["downloads", undefined],
    ["torrents/info/../other", undefined],
    ["torrents/addMagnet", { magnet: "unsupported" }],
    ["unrestrict/link", { link: "https://other.example/fixture" }],
    ["unrestrict/link", { link, remote: "0" }],
  ];
  for (const [path, fields] of denied) {
    await expect(async () => session.api(signal, path, z.null(), fields)).rejects.toMatchObject({
      code: "unsupported",
    });
  }
  expect(request).toHaveBeenCalledTimes(1);
  session.disconnect();
});

it("does not replay an uncertain remote write or fall back to a direct link", async () => {
  const client = await connect();
  ready();
  request.mockRejectedValueOnce(new Error(token));
  for (let n = 0; n < 2; n++) {
    await expect(client.deliver(candidate, signal)).rejects.toMatchObject({
      code: "reconcile",
      message: "reconcile",
    });
  }
  expect(request).toHaveBeenCalledTimes(4);
  client.disconnect();
});

it("disposes the deadline and cancels subsequent requests on disconnect", async () => {
  const client = await connect();
  expect(vi.getTimerCount()).toBe(1);
  client.disconnect();
  expect(client.signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  await expect(client.ready([candidate], signal)).rejects.toMatchObject({ code: "cancelled" });
  expect(request).toHaveBeenCalledTimes(1);
});
