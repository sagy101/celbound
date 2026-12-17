import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VideoCandidate } from "../../lib/cinema";
import { connectRealDebrid } from "./client";
import { deliveryOrigin } from "./delivery";

const root = "https://api.real-debrid.com/rest/1.0/";
const token = "fictional-token";
const candidate: VideoCandidate = {
  hash: "a".repeat(40),
  filename: "Sky Courier S01E02.mp4",
  fileIndex: 0,
  bytes: 12345678,
  seeders: null,
  observedAt: null,
};
const row = { id: "new", hash: candidate.hash, status: "downloaded" };
const file = { id: 7, path: "/" + candidate.filename, selected: 1, bytes: candidate.bytes };
const restricted = "https://real-debrid.com/d/abc";
const info = { ...row, files: [file], links: [restricted], progress: 100 };
const download = "https://a.download.real-debrid.com/xyz";
const media = { filename: candidate.filename, filesize: candidate.bytes, download };
const account = { type: "premium", premium: 36000 };
const history = (rows: object[]) =>
  Response.json(rows, { headers: { "X-Total-Count": String(rows.length) } });
const empty = () => new Response(null, { status: 204 });
const added = () => Response.json({ id: row.id }, { status: 201 });
const request = vi.fn<typeof fetch>();
function postBody(options?: RequestInit) {
  if (!(options?.body instanceof URLSearchParams)) throw Error("Expected a form POST");
  return options.body.toString();
}
function respond(...responses: Response[]) {
  for (const response of responses) request.mockResolvedValueOnce(response);
}
let controller = new AbortController();
function connect(profile = account) {
  respond(Response.json(profile));
  return connectRealDebrid(token, controller.signal);
}
const healthy = () => ({ ...candidate, seeders: 5, observedAt: Date.now() });
beforeEach(() => {
  vi.useFakeTimers();
  controller = new AbortController();
  vi.stubGlobal("window", { isSecureContext: true, location: { hostname: "localhost" } });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  request.mockReset();
  vi.useRealTimers();
});

it("refuses server and insecure contexts, malformed tokens and non-premium accounts", async () => {
  vi.stubGlobal("window", undefined);
  await expect(connectRealDebrid(token, controller.signal)).rejects.toMatchObject({
    code: "unsupported",
  });
  vi.stubGlobal("window", { isSecureContext: false });
  await expect(connectRealDebrid(token, controller.signal)).rejects.toMatchObject({
    code: "unsupported",
  });
  vi.stubGlobal("window", { isSecureContext: true, location: { hostname: "localhost" } });
  await expect(connectRealDebrid("bad\ntoken", controller.signal)).rejects.toMatchObject({
    code: "authorization",
  });
  expect(request).not.toHaveBeenCalled();
  await expect(connect({ ...account, type: "free" })).rejects.toMatchObject({
    code: "authorization",
  });
  await expect(connect({ ...account, premium: 0 })).rejects.toMatchObject({
    code: "authorization",
  });
});

it("uses the bearer on the provider API only, with no redirects or cookies, disconnects locally", async () => {
  const client = await connect();
  expect(request).toHaveBeenCalledWith(
    root + "user",
    expect.objectContaining({
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }),
  );
  expect(JSON.stringify(client)).not.toContain(token);
  client.disconnect();
  await expect(client.ready([candidate], controller.signal)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(request).toHaveBeenCalledTimes(1);
});
it.each([1, 36000])("expires before the device or account limit (%i)", async (premium) => {
  const client = await connect({ ...account, premium });
  vi.advanceTimersByTime(Math.min(premium, 7200) * 1000);
  expect(client.signal.aborted).toBe(true);
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(request).toHaveBeenCalledTimes(1);
});
it.each([401, 403])("invalidates the client on revoked credentials (%i)", async (status) => {
  const client = await connect();
  respond(new Response(token, { status }));
  await expect(client.ready([candidate], controller.signal)).rejects.toMatchObject({
    code: "authorization",
  });
  expect(client.signal.aborted).toBe(true);
});
it("respects provider cooldowns without polling or automatic retries", async () => {
  const client = await connect();
  respond(new Response(null, { status: 429, headers: { "Retry-After": "9" } }), empty());
  await expect(client.ready([candidate], controller.signal)).rejects.toMatchObject({
    code: "rate-limit",
  });
  vi.advanceTimersByTime(8000);
  await expect(client.ready([candidate], controller.signal)).rejects.toMatchObject({
    code: "rate-limit",
  });
  expect(request).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1000);
  expect(await client.ready([candidate], controller.signal)).toBeNull();
});
it("redacts transport, response and schema failures and limits streamed data", async () => {
  request.mockRejectedValueOnce(new Error(token));
  respond(
    new Response(token),
    Response.json({ type: token }),
    Response.json({ ...account, padding: "x".repeat(2100000) }),
  );
  for (let i = 0; i < 4; i++) {
    await expect(connectRealDebrid(token, controller.signal)).rejects.toMatchObject({
      code: "unavailable",
      message: "unavailable",
    });
  }
});
it("ignores pending and unrelated transfers without writing or trusting a cache hint", async () => {
  const client = await connect();
  respond(
    history([
      { ...row, status: "downloading" },
      { ...row, id: "other", hash: "b".repeat(40) },
    ]),
  );
  expect(await client.ready([candidate], controller.signal)).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it.each([true, false])(
  "ranks downloaded candidates independently of discovery and transfer order (%s)",
  async (reversed) => {
    const client = await connect();
    const other = { ...row, id: "other", hash: "b".repeat(40) };
    const larger = { ...candidate, hash: other.hash, bytes: 23456789 };
    const pending = { ...row, id: "preparing", hash: "c".repeat(40), status: "queued" };
    const smaller = { ...candidate, hash: pending.hash, bytes: 12345 };
    respond(history(reversed ? [row, other, pending] : [pending, other, row]), Response.json(info));
    expect(await client.ready([smaller, larger, candidate, candidate], controller.signal)).toEqual(
      candidate,
    );
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      root + "user",
      root + "torrents?limit=5000",
      root + "torrents/info/new",
    ]);
  },
);
it("ranks current peer evidence over file size for ready files", async () => {
  const client = await connect();
  const other = { ...row, id: "other", hash: "b".repeat(40) };
  const smaller = { ...candidate, hash: other.hash, bytes: 12345 };
  respond(history([other, row]), Response.json(info));
  expect(await client.ready([smaller, healthy()], controller.signal)).toEqual(healthy());
});
it.each([
  { ...candidate, bytes: 42 },
  { ...candidate, filename: "Sky Courier S01E03.mp4" },
])("ignores ambiguous discovered file %#", async (conflict) => {
  const client = await connect();
  respond(history([row]), Response.json(info));
  expect(await client.ready([candidate, conflict], controller.signal)).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it.each([
  { ...row, id: "other" },
  { ...row, hash: "b".repeat(40) },
])("ignores ambiguous account transfer %#", async (conflict) => {
  const client = await connect();
  respond(history([row, conflict]), Response.json(info));
  expect(await client.ready([candidate], controller.signal)).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it("rechecks the exact ready file, leaving the first media request to the native player", async () => {
  const client = await connect();
  respond(history([row]), Response.json(info));
  const choice = await client.ready([candidate], controller.signal);
  expect(choice).toEqual(candidate);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    root + "user",
    root + "torrents?limit=5000",
    root + "torrents/info/new",
  ]);
  expect(request.mock.calls.every(([, options]) => !options?.body)).toBe(true);
  respond(history([row]), Response.json(info), Response.json(media));
  const playback = await client.deliver(candidate, controller.signal);
  expect(playback).toEqual({
    url: download,
    bytes: candidate.bytes,
    cut: createHash("sha256")
      .update(candidate.hash + ":0:12345678")
      .digest("hex"),
  });
  expect(postBody(request.mock.calls.at(-1)?.[1])).toBe(
    new URLSearchParams([["link", restricted]]).toString(),
  );
  expect(request.mock.calls.slice(3).map(([url]) => url)).toEqual([
    root + "torrents?limit=5000",
    root + "torrents/info/new",
    root + "unrestrict/link",
  ]);
  respond(
    history([row]),
    Response.json(info),
    Response.json({ ...media, download: download + "2" }),
  );
  expect((await client.deliver(candidate, controller.signal)).cut).toBe(playback.cut);
});
it.each([
  { ...info, id: "other" },
  { ...info, hash: "b".repeat(40) },
  { ...info, status: "downloading" },
  { ...info, files: [file, { ...file, id: 2 }] },
  { ...info, files: [{ ...file, selected: 0 }] },
  { ...info, files: [{ ...file, path: "../" + candidate.filename }] },
  { ...info, files: [{ ...file, path: "Sky Courier S01E03.mp4" }] },
  { ...info, files: [{ ...file, bytes: 42 }] },
  { ...info, links: [restricted, restricted] },
  { ...info, links: ["https://real-debrid.com@invalid.test/d/test"] },
])("refuses mismatched or ambiguous transfer %# before requesting a link", async (data) => {
  const client = await connect();
  respond(history([row]), Response.json(data));
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request).toHaveBeenCalledTimes(3);
});
it.each([
  { ...media, download: "http://a.download.real-debrid.com/media" },
  { ...media, download: "https://a.download.real-debrid.com.invalid.test/media" },
  { ...media, download: "https://user@a.download.real-debrid.com/media" },
  { ...media, download: "https://a.download.real-debrid.com:8000/media" },
  { ...media, filename: "another.mp4" },
  { ...media, filesize: 10 },
])("rejects link substitution %# before contacting a media server", async (data) => {
  const client = await connect();
  respond(history([row]), Response.json(info), Response.json(data));
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  expect(request).toHaveBeenCalledTimes(4);
});
it("exposes only the validated delivery origin while preserving the exact signed URL", async () => {
  const url = download + "/Sky%20Courier.mp4?signature=a%2Fb&format=mp4";
  expect(deliveryOrigin(url)).toBe("https://a.download.real-debrid.com");
  const client = await connect();
  respond(history([row]), Response.json(info), Response.json({ ...media, download: url }));
  await expect(client.deliver(candidate, controller.signal)).resolves.toMatchObject({ url });
  expect(request).toHaveBeenCalledTimes(4);
});

it.each([
  "not a URL",
  "http://a.real-debrid.com/file",
  "https://real-debrid.com/file",
  "https://api.real-debrid.com/file",
  "https://www.real-debrid.com/file",
  "https://a.real-debrid.com.invalid.test/file",
  "https://a.real-debrid.com./file",
  "https://a..real-debrid.com/file",
  "https://-a.real-debrid.com/file",
  "https://a-.real-debrid.com/file",
  "https://a_b.real-debrid.com/file",
  "https://A.real-debrid.com/file",
  "https://user:secret@a.real-debrid.com/file",
  "https://a.real-debrid.com:443/file",
  "https://a.real-debrid.com:8443/file",
  "https://a.real-debrid.com/",
  "https://a.real-debrid.com/?file=one",
  download + "#fragment",
  download + "\u0000",
  download + "\\file",
  download + "/../file",
  download + "/%2e%2e/file",
  download + "%2Ffile",
  download + "%5cfile",
  download + "%0d%0afile",
  download + "%00file",
  download + "%not-encoded",
  download + "a".repeat(4096),
])("refuses unsafe or noncanonical delivery URL %# without exposing it", (url) => {
  expect(() => deliveryOrigin(url)).toThrow(
    expect.objectContaining({ code: "unsafe", message: "unsafe" }),
  );
});

it("blocks replay after rejected delivery without disabling read-only checks", async () => {
  const client = await connect();
  respond(
    history([row]),
    Response.json(info),
    Response.json({ ...media, download: download + "/../file" }),
    history([row]),
    Response.json(info),
  );
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  await expect(client.ready([candidate], controller.signal)).resolves.toEqual(candidate);
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  await expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
    code: "reconcile",
  });
  expect(request.mock.calls.filter(([, options]) => options?.body)).toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(6);
});
it("requires reconciliation after cancellation during link generation", async () => {
  const client = await connect();
  const playback = new AbortController();
  respond(history([row]), Response.json(info));
  request.mockImplementationOnce(() => {
    playback.abort();
    return Promise.resolve(Response.json(media));
  });
  await expect(client.deliver(candidate, playback.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "reconcile",
  });
  expect(request).toHaveBeenCalledTimes(4);
});
it("allows a retry when verification failed before any link request", async () => {
  const client = await connect();
  respond(
    history([row]),
    Response.json({ ...info, links: [] }),
    history([row]),
    Response.json(info),
    Response.json(media),
  );
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  await expect(client.deliver(candidate, controller.signal)).resolves.toMatchObject({
    url: download,
  });
  expect(request.mock.calls.filter(([, options]) => options?.body)).toHaveLength(1);
});
it("requires explicit rights, fresh positive counts, and a safe candidate before preparation", async () => {
  const client = await connect();
  await expect(client.prepare(healthy(), controller.signal, false)).rejects.toMatchObject({
    code: "unsafe",
  });
  for (const choice of [
    candidate,
    { ...healthy(), seeders: 0 },
    { ...healthy(), seeders: 4 },
    { ...healthy(), observedAt: Date.now() + 1000 },
    { ...healthy(), observedAt: 0 },
    { ...healthy(), filename: "video.exe" },
    { ...healthy(), hash: "invalid" },
  ]) {
    await expect(client.prepare(choice, controller.signal, true)).rejects.toMatchObject({
      code: "unsafe",
    });
  }
  expect(request).toHaveBeenCalledTimes(1);
});
it("refuses duplicate transfers, incomplete snapshots and pre-existing IDs", async () => {
  const client = await connect();
  respond(
    history([row]),
    Response.json([]),
    Response.json([], { headers: { "X-Total-Count": "1" } }),
    history([{ ...row, hash: "b".repeat(40) }]),
    added(),
  );
  for (let i = 0; i < 4; i++)
    await expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
      code: "conflict",
    });
  expect(request.mock.calls.filter(([, options]) => options?.body)).toHaveLength(1);
});
const waiting = {
  ...info,
  status: "waiting_files_selection",
  files: [{ ...file, selected: 0 }],
  links: [],
  progress: 0,
};
it("prepares once, selecting only the exact provider file ID and reporting bounded progress", async () => {
  const client = await connect();
  respond(
    empty(),
    added(),
    Response.json(waiting),
    empty(),
    Response.json(waiting),
    Response.json({ ...info, status: "downloading", progress: 50 }),
    Response.json(info),
    Response.json(media),
  );
  const progress = vi.fn();
  const run = expect(
    client.prepare(healthy(), controller.signal, true, progress),
  ).resolves.toMatchObject({ url: download });
  await vi.advanceTimersByTimeAsync(10000);
  await run;
  expect(progress).toHaveBeenCalledWith(50);
  expect(
    request.mock.calls.flatMap(([url, options]) =>
      options?.body ? [[url, postBody(options)]] : [],
    ),
  ).toEqual([
    [
      root + "torrents/addMagnet",
      new URLSearchParams({ magnet: "magnet:?xt=urn:btih:" + candidate.hash }).toString(),
    ],
    [root + "torrents/selectFiles/new", "files=7"],
    [root + "unrestrict/link", new URLSearchParams([["link", restricted]]).toString()],
  ]);
});
it("protects existing records and stops on interrupted write with no automatic replay or cleanup", async () => {
  const client = await connect();
  respond(empty());
  request.mockRejectedValueOnce(new TypeError("offline"));
  await expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
    code: "reconcile",
  });
  await expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
    code: "reconcile",
  });
  expect(request).toHaveBeenCalledTimes(3);
});
it("cancels polling, blocks concurrent writes and leaves account records alone", async () => {
  const client = await connect();
  respond(empty(), added(), Response.json({ ...info, status: "queued" }));
  const signal = new AbortController();
  const run = client.prepare(healthy(), signal.signal, true);
  await expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
    code: "conflict",
  });
  await vi.advanceTimersByTimeAsync(100);
  signal.abort();
  await expect(run).rejects.toMatchObject({ code: "cancelled" });
  await vi.advanceTimersByTimeAsync(10000);
  expect(request).toHaveBeenCalledTimes(4);
});
it("bounds preparation attempts and never re-selects a stalled file", async () => {
  const client = await connect();
  respond(empty(), added(), Response.json(waiting), empty());
  request.mockImplementation(() => Promise.resolve(Response.json(waiting)));
  const result = expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
    code: "timeout",
  });
  await vi.advanceTimersByTimeAsync(120000);
  await result;
  expect(request.mock.calls.filter(([, options]) => options?.body)).toHaveLength(2);
  expect(request.mock.calls.length).toBeLessThanOrEqual(44);
});

it("stops a pending file check on local disconnect", async () => {
  const client = await connect();
  respond(history([row]));
  let detached = false;
  request.mockImplementationOnce(
    (url, options) =>
      new Promise((resolve, reject) => {
        options?.signal?.addEventListener("abort", () => {
          detached = true;
          reject(Error("disconnected"));
        });
      }),
  );
  const run = client.deliver(candidate, controller.signal);
  await vi.advanceTimersByTimeAsync(1);
  client.disconnect();
  await expect(run).rejects.toMatchObject({ code: "cancelled" });
  expect(detached).toBe(true);
});
it("rejects a changed file ID or size after file selection", async () => {
  for (const changed of [
    { ...file, id: 33 },
    { ...file, bytes: 44 },
  ]) {
    const client = await connect();
    respond(
      empty(),
      added(),
      Response.json(waiting),
      empty(),
      Response.json({ ...info, files: [changed] }),
    );
    const run = expect(
      client.prepare({ ...healthy(), bytes: null }, controller.signal, true),
    ).rejects.toMatchObject({ code: "unsafe" });
    await vi.advanceTimersByTimeAsync(4000);
    await run;
  }
});
it("uses verified bytes when discovery had no size", async () => {
  const client = await connect();
  respond(history([row]), Response.json(info));
  expect(await client.ready([{ ...candidate, bytes: null }], controller.signal)).toEqual(candidate);
});

it("rejects hosted or lookalike origins before touching credentials", async () => {
  for (const hostname of [
    "example.org",
    "localhost.example.org",
    "127.0.0.1.example.org",
    "192.168.0.2",
  ]) {
    vi.stubGlobal("window", { isSecureContext: true, location: { hostname } });
    await expect(connectRealDebrid(token, controller.signal)).rejects.toMatchObject({
      code: "unsupported",
    });
  }
  expect(request).not.toHaveBeenCalled();
  vi.stubGlobal("window", { isSecureContext: true, location: { hostname: "127.0.0.1" } });
  const client = await connect();
  client.disconnect();
});
