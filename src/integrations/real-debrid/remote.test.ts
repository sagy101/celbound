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

function ready(snapshot = details) {
  request
    .mockResolvedValueOnce(Response.json([row]))
    .mockResolvedValueOnce(Response.json(snapshot));
}

const finalURL = "https://second.download.real-debrid.com/file.mp4?signature=a%3D";
const length = String(candidate.bytes);
function head(status = 200, size = length, ranges = "bytes") {
  const headers = new Headers();
  if (size) headers.set("Content-Length", size);
  if (ranges) headers.set("Accept-Ranges", ranges);
  return new Response(null, { status, headers });
}

function redirect(location: string, status = 302) {
  return new Response(null, { status, headers: { Location: location } });
}

function expectHeads(urls: string[]) {
  const heads = request.mock.calls.filter(
    ([url]) => typeof url !== "string" || !url.startsWith(root),
  );
  expect(heads.map(([url]) => url)).toEqual(urls);
  for (const [, options] of heads) {
    expect(options).toMatchObject({
      method: "HEAD",
      credentials: "omit",
      redirect: "manual",
      cache: "no-store",
    });
    const headers = new Headers(options?.headers);
    for (const name of ["authorization", "cookie", "referer", "x-cinema-tab"])
      expect(headers.has(name)).toBe(false);
    expect(options?.body).toBeUndefined();
  }
}

it("offers and delivers an exact ready MKV after the remote media check", async () => {
  const client = await connect();
  const choice = { ...candidate, filename: "Lantern Post S01E02.MKV" };
  const selected = { ...file, path: "/Series/" + choice.filename };
  const snapshot = { ...details, files: [selected] };
  ready(snapshot);
  expect(await client.readyChoices([choice], signal)).toEqual([choice]);
  ready(snapshot);
  request
    .mockResolvedValueOnce(Response.json({ ...media, filename: choice.filename }))
    .mockResolvedValueOnce(head());
  await expect(client.deliver(choice, signal)).resolves.toMatchObject({
    url: media.download,
    bytes: choice.bytes,
  });
  expectHeads([media.download]);
});

it("rechecks a ready file and verifies every Remote Traffic link with an anonymous HEAD", async () => {
  const client = await connect();
  ready();
  expect(await client.readyChoices([candidate], signal)).toEqual([candidate]);
  for (let n = 0; n < 2; n++) {
    ready();
    request.mockResolvedValueOnce(Response.json(media)).mockResolvedValueOnce(head());
    await expect(client.deliver(candidate, signal)).resolves.toMatchObject({
      url: media.download,
      bytes: candidate.bytes,
    });
    expect(request.mock.calls.at(-1)?.[0]).toBe(media.download);
  }
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    root + "user",
    root + "torrents?limit=5000",
    root + "torrents/info/ready",
    root + "torrents?limit=5000",
    root + "torrents/info/ready",
    root + "unrestrict/link",
    media.download,
    root + "torrents?limit=5000",
    root + "torrents/info/ready",
    root + "unrestrict/link",
    media.download,
  ]);
  expectHeads([media.download, media.download]);
  for (const [url, options] of request.mock.calls) {
    if (url === media.download) continue;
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

it("verifies exactly one 302 destination before returning its signed URL", async () => {
  const client = await connect();
  ready();
  request
    .mockResolvedValueOnce(Response.json(media))
    .mockResolvedValueOnce(redirect(finalURL))
    .mockResolvedValueOnce(head());
  await expect(client.deliver(candidate, signal)).resolves.toMatchObject({
    url: finalURL,
    bytes: candidate.bytes,
  });
  expectHeads([media.download, finalURL]);
  expect(request).toHaveBeenCalledTimes(6);
  client.disconnect();
});

async function expectReconciliation(download: string, heads: Response[], urls: string[]) {
  const client = await connect();
  ready();
  request.mockResolvedValueOnce(Response.json({ ...media, download }));
  for (const response of heads) request.mockResolvedValueOnce(response);
  request.mockRejectedValueOnce(new Error(token));
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(client.deliver(candidate, signal)).rejects.toMatchObject({
      code: "reconcile",
      message: "reconcile",
    });
  }
  expectHeads(urls);
  expect(request).toHaveBeenCalledTimes(4 + urls.length);
  client.disconnect();
}

it.each([
  "https://other.real-debrid.com/video",
  "https://download.real-debrid.com/video",
  "https://otherdownload.real-debrid.com/video",
  "https://other.download.real-debrid.com.example/video",
  "http://second.download.real-debrid.com/video",
  "https://second.download.real-debrid.com:443/video",
  "https://second.download.real-debrid.com:8443/video",
  "https://user@second.download.real-debrid.com/video",
  "https://second.download.real-debrid.com/../video",
  "https://second.download.real-debrid.com/video#private",
])("rejects unsafe URL %# before either the initial or redirected HEAD", async (url) => {
  await expectReconciliation(url, [], []);
  request.mockReset();
  await expectReconciliation(media.download, [redirect(url)], [media.download]);
});

it.each([
  ["missing redirect target", head(302)],
  ["permanent redirect", redirect(finalURL, 301)],
  ["temporary redirect other than 302", redirect(finalURL, 307)],
  ["partial response", head(206)],
  ["missing size", head(200, "")],
  ["wrong size", head(200, "123455")],
  ["malformed size", head(200, length + " bytes")],
  ["missing range support", head(200, length, "")],
  ["unsupported range unit", head(200, length, "none")],
] as const)("locks delivery after %s on either HEAD", async (_, response) => {
  await expectReconciliation(media.download, [response], [media.download]);
  request.mockReset();
  await expectReconciliation(
    media.download,
    [redirect(finalURL), response],
    [media.download, finalURL],
  );
});

it("never follows a second redirect to another otherwise valid host", async () => {
  await expectReconciliation(
    media.download,
    [redirect(finalURL), redirect("https://third.download.real-debrid.com/file")],
    [media.download, finalURL],
  );
});

it("redacts an interrupted verification and never repeats issuance", async () => {
  await expectReconciliation(media.download, [], [media.download]);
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

it("rejects the browser-only prepare method even with consent and a healthy candidate", async () => {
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

it("refuses unrelated remote requests and requires a single validated field for issuance", async () => {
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
