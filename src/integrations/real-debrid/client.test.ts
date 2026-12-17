import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VideoCandidate } from "../../lib/cinema";
import { connectRealDebrid, supportsRealDebrid } from "./client";
import { deliveryOrigin } from "./delivery";
import { connectRemoteDebrid } from "./remote.server";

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
  vi.stubGlobal("window", {
    isSecureContext: true,
    location: new URL("https://tracker.example.org"),
  });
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
  vi.stubGlobal("window", {
    isSecureContext: true,
    location: new URL("https://tracker.example.org"),
  });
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

it("keeps the token out of serialized state and disconnects locally", async () => {
  const client = await connect();
  expect(JSON.stringify(client)).not.toContain(token);
  client.disconnect();
  await expect(client.ready([candidate], controller.signal)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(request).toHaveBeenCalledTimes(1);
});

const limits = [
  { premium: 1, lifetime: 1000 },
  { premium: 36000, lifetime: 7200000 },
];

it.each(limits)(
  "disconnects an idle client exactly at its $lifetime ms limit",
  async ({ premium, lifetime }) => {
    const client = await connect({ ...account, premium });
    vi.advanceTimersByTime(lifetime - 1);
    expect(client.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(client.signal.aborted).toBe(true);
    await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it.each(limits)(
  "blocks requests at $lifetime ms even when a suspended tab has not run its timer",
  async ({ premium, lifetime }) => {
    const client = await connect({ ...account, premium });
    const deadline = Date.now() + lifetime;
    vi.setSystemTime(deadline - 1);
    respond(empty(), empty());
    expect(await client.ready([candidate], controller.signal)).toBeNull();
    vi.setSystemTime(deadline);
    expect(client.signal.aborted).toBe(false);
    await expect(client.ready([candidate], controller.signal)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(client.signal.aborted).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  },
);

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
    { ...healthy(), filename: "../video.mkv" },
    { ...healthy(), filename: "video.mkv.exe" },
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
it("prepares only the indexed MKV beside unselected subtitles", async () => {
  const client = await connect();
  const choice = { ...healthy(), filename: "Sky Courier S01E02.mkv", fileIndex: 1 };
  const subtitles = { ...file, id: 2, path: "/Sky Courier S01E02.srt", selected: 0 };
  const selected = { ...file, path: "/" + choice.filename };
  respond(
    empty(),
    added(),
    Response.json({ ...waiting, files: [subtitles, { ...selected, selected: 0 }] }),
    empty(),
    Response.json({ ...info, files: [subtitles, selected] }),
    Response.json({ ...media, filename: choice.filename }),
  );
  const run = expect(client.prepare(choice, controller.signal, true)).resolves.toMatchObject({
    url: download,
    bytes: choice.bytes,
  });
  await Promise.all([run, vi.advanceTimersByTimeAsync(3000)]);
  const selections = request.mock.calls.filter(
    ([url]) => url === root + "torrents/selectFiles/new",
  );
  expect(selections.map(([, options]) => postBody(options))).toEqual(["files=7"]);
});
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

it.each(["http://localhost:3000", "http://127.0.0.1:3000", "https://tracker.example.org"])(
  "connects directly from a secure browser at %s without sending the token to the app",
  async (origin) => {
    vi.stubGlobal("window", { isSecureContext: true, location: new URL(origin) });
    expect(supportsRealDebrid()).toBe(true);
    const client = await connect();
    respond(history([row]), Response.json(info), Response.json(media));
    await client.deliver(candidate, controller.signal);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      root + "user",
      root + "torrents?limit=5000",
      root + "torrents/info/new",
      root + "unrestrict/link",
    ]);
    for (const [, options] of request.mock.calls) {
      expect(options).toMatchObject({
        headers: { Authorization: "Bearer " + token },
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
    }
    client.disconnect();
  },
);

it.each([
  "http://example.org",
  "http://localhost.example.org",
  "http://127.0.0.1.example.org",
  "http://192.168.0.2",
  "ftp://localhost",
  "file:///index.html",
])("rejects %s even when the browser reports a secure context", async (origin) => {
  vi.stubGlobal("window", { isSecureContext: true, location: new URL(origin) });
  expect(supportsRealDebrid()).toBe(false);
  await expect(connectRealDebrid(token, controller.signal)).rejects.toMatchObject({
    code: "unsupported",
  });
  expect(request).not.toHaveBeenCalled();
});

it.each([false, undefined, "false"])(
  "requires an affirmative browser security check on HTTPS (%s)",
  async (isSecureContext) => {
    vi.stubGlobal("window", { isSecureContext, location: new URL("https://tracker.example.org") });
    expect(supportsRealDebrid()).toBe(false);
    await expect(connectRealDebrid(token, controller.signal)).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(request).not.toHaveBeenCalled();
  },
);

const independent = { ...row, id: "standalone", hash: "b".repeat(40) };
const standalone = { ...candidate, hash: independent.hash, bytes: 20_000_000 };
const secondInfo = { ...info, ...independent, files: [{ ...file, bytes: standalone.bytes }] };
const sibling = { ...file, id: 8, selected: 0, path: "/Sky Courier S01E01.mp4" };
const pack = { ...info, files: [file, sibling] };

it("excludes a selected MKV with a second video from ready choices and delivery", async () => {
  const client = await connect();
  const choice = { ...candidate, filename: "Sky Courier S01E02.mkv" };
  const files = [{ ...file, path: "/" + choice.filename }, sibling];
  const details = { ...info, files };
  respond(history([row]), Response.json(details), history([row]), Response.json(details));
  expect(await client.readyChoices([choice], controller.signal)).toEqual([]);
  await expect(client.deliver(choice, controller.signal)).rejects.toMatchObject({ code: "unsafe" });
  expect(request).toHaveBeenCalledTimes(5);
  expect(request.mock.calls.every(([, options]) => !options?.body)).toBe(true);
});

it("checks one independent standalone file after a higher-ranked video pack", async () => {
  const client = await connect();
  respond(history([independent, row]), Response.json(pack), Response.json(secondInfo));
  const sameHash = { ...candidate, fileIndex: 1, bytes: 14_000_000 };
  expect(await client.ready([standalone, sameHash, candidate], controller.signal)).toEqual(
    standalone,
  );
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    root + "user",
    root + "torrents?limit=5000",
    root + "torrents/info/new",
    root + "torrents/info/standalone",
  ]);
  expect(
    request.mock.calls.every(([, options]) => !options?.method || options.method === "GET"),
  ).toBe(true);
});

it("bounds pack rejection to two independent details without accepting a third", async () => {
  const client = await connect();
  const third = { ...row, id: "third", hash: "c".repeat(40) };
  respond(
    history([row, independent, third]),
    Response.json(pack),
    Response.json({ ...secondInfo, files: [...secondInfo.files, sibling] }),
  );
  const last = { ...candidate, hash: third.hash, bytes: 25_000_000 };
  await expect(
    client.ready([candidate, standalone, last], controller.signal),
  ).rejects.toMatchObject({ code: "unsafe" });
  expect(request).toHaveBeenCalledTimes(4);
});

it.each([
  { ...pack, id: "wrong" },
  { ...pack, hash: independent.hash },
  { ...pack, links: [restricted, restricted] },
  { ...pack, files: [file, { ...sibling, selected: 1 }] },
  { ...pack, files: [file, { ...sibling, id: file.id }] },
  { ...pack, files: [file, { ...sibling, path: "../other.mp4" }] },
  { ...pack, files: [file, { ...sibling, path: "/other.exe" }] },
  { ...pack, files: [file, { ...sibling, path: "/other/" + candidate.filename }] },
  { ...pack, files: [{ ...file, selected: 0 }, sibling] },
  { ...pack, progress: 85 },
])("does not skip an ambiguous transfer to keep looking %#", async (data) => {
  const client = await connect();
  respond(history([row, independent]), Response.json(data), Response.json(secondInfo));
  await expect(client.ready([candidate, standalone], controller.signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  [401, "authorization"],
  [429, "rate-limit"],
  [500, "unavailable"],
] as const)("stops readiness immediately on HTTP %i", async (status, code) => {
  const client = await connect();
  respond(history([row, independent]), new Response(null, { status }), Response.json(secondInfo));
  await expect(client.ready([candidate, standalone], controller.signal)).rejects.toMatchObject({
    code,
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it("never requests a link for a rejected video pack", async () => {
  const client = await connect();
  respond(history([row]), Response.json(pack));
  await expect(client.deliver(candidate, controller.signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it("does not try a different file after a failed details request", async () => {
  const client = await connect();
  respond(history([row, independent]));
  request.mockRejectedValueOnce(new TypeError("offline"));
  respond(Response.json(secondInfo));
  await expect(client.ready([candidate, standalone], controller.signal)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it("refuses a changed standalone file after skipping a pack", async () => {
  const client = await connect();
  respond(
    history([row, independent]),
    Response.json(pack),
    Response.json({
      ...secondInfo,
      files: [file],
    }),
  );
  await expect(client.ready([candidate, standalone], controller.signal)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request).toHaveBeenCalledTimes(4);
});

it("never selects files or generates a link after preparation encounters a pack", async () => {
  const client = await connect();
  respond(empty(), added(), Response.json({ ...waiting, files: [...waiting.files, sibling] }));
  await expect(client.prepare(healthy(), controller.signal, true)).rejects.toMatchObject({
    code: "unsafe",
  });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    root + "user",
    root + "torrents?limit=5000",
    root + "torrents/addMagnet",
    root + "torrents/info/new",
  ]);
});

const thirdRow = { ...row, id: "third", hash: "c".repeat(40) };
const fourthRow = { ...row, id: "fourth", hash: "d".repeat(40) };
const thirdFile = { ...candidate, hash: thirdRow.hash, bytes: 25_000_000 };
const fourthFile = { ...candidate, hash: fourthRow.hash, bytes: 32_000_000 };
const thirdInfo = { ...info, ...thirdRow, files: [{ ...file, bytes: thirdFile.bytes }] };

it("offers up to three ranked standalone releases with one inventory and reads only", async () => {
  const client = await connect();
  respond(
    history([fourthRow, thirdRow, row, independent]),
    Response.json(info),
    Response.json(secondInfo),
    Response.json(thirdInfo),
  );
  const input = [fourthFile, standalone, thirdFile, candidate, candidate];
  expect(await client.readyChoices(input, controller.signal)).toEqual([
    candidate,
    standalone,
    thirdFile,
  ]);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    root + "user",
    root + "torrents?limit=5000",
    root + "torrents/info/new",
    root + "torrents/info/standalone",
    root + "torrents/info/third",
  ]);
  expect(
    request.mock.calls.every(([, options]) => !options?.method || options.method === "GET"),
  ).toBe(true);
});

it("ranks release choices by verified bytes when a hint omitted the size", async () => {
  const client = await connect();
  respond(history([row, independent]), Response.json(secondInfo), Response.json(info));
  const unknownSize = { ...candidate, bytes: null };
  expect(await client.readyChoices([unknownSize, standalone], controller.signal)).toEqual([
    candidate,
    standalone,
  ]);
  expect(unknownSize.bytes).toBeNull();
});

it("skips packs and other indexes of the same hash inside the three-read budget", async () => {
  const client = await connect();
  respond(
    history([fourthRow, row, thirdRow, independent]),
    Response.json(pack),
    Response.json(secondInfo),
    Response.json(thirdInfo),
  );
  const sameHash = { ...candidate, fileIndex: 1, bytes: 14_000_000 };
  expect(
    await client.readyChoices(
      [sameHash, standalone, thirdFile, candidate, fourthFile],
      controller.signal,
    ),
  ).toEqual([standalone, thirdFile]);
  expect(request).toHaveBeenCalledTimes(5);
});

it("omits ambiguous inventory hashes and offers no choices for a pack alone", async () => {
  const client = await connect();
  respond(
    history([row, { ...row, id: "duplicate" }, independent]),
    Response.json(secondInfo),
    history([row]),
    Response.json(pack),
  );
  expect(await client.readyChoices([candidate, standalone], controller.signal)).toEqual([
    standalone,
  ]);
  expect(await client.readyChoices([candidate], controller.signal)).toEqual([]);
});

it.each([
  [401, "authorization"],
  [429, "rate-limit"],
  [500, "unavailable"],
] as const)("never hides a later HTTP %i behind partial release choices", async (status, code) => {
  const client = await connect();
  respond(
    history([row, independent, thirdRow]),
    Response.json(info),
    new Response(null, { status }),
    Response.json(thirdInfo),
  );
  await expect(
    client.readyChoices([candidate, standalone, thirdFile], controller.signal),
  ).rejects.toMatchObject({ code });
  expect(request).toHaveBeenCalledTimes(4);
});

it("rejects a later conflicting release even when the first file passed", async () => {
  const client = await connect();
  respond(
    history([row, independent]),
    Response.json(info),
    Response.json({ ...secondInfo, links: [restricted, restricted] }),
  );
  await expect(
    client.readyChoices([candidate, standalone], controller.signal),
  ).rejects.toMatchObject({ code: "unsafe" });
});

it("cancels the remaining release checks mid-inventory", async () => {
  const client = await connect();
  respond(history([row, independent]));
  request.mockImplementationOnce(() => {
    controller.abort();
    return Promise.resolve(Response.json(info));
  });
  await expect(
    client.readyChoices([candidate, standalone], controller.signal),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([false, true])(
  "reserves ready MP4 and WebM choices before smaller MKVs within three reads (reversed %s)",
  async (reversed) => {
    const client = await connect();
    const webm = { ...standalone, filename: "Sky Courier S01E02.webm" };
    const mkv = { ...thirdFile, filename: "Sky Courier S01E02.MKV", bytes: 1_000_000 };
    const files = [
      candidate,
      webm,
      mkv,
      { ...mkv, hash: fourthRow.hash, filename: "Sky Courier S01E02.mkv", bytes: 2_000_000 },
      { ...mkv, hash: "e".repeat(40), bytes: 3_000_000 },
    ];
    const entries = files.map(({ hash }, index) => ({ ...row, hash, id: String(index) }));
    respond(history(reversed ? entries.toReversed() : entries));
    request.mockImplementation((url) => {
      const entry = entries.find(({ id }) => url === root + "torrents/info/" + id);
      const source = files.find(({ hash }) => hash === entry?.hash);
      if (!entry || !source) throw Error("Unexpected detail request");
      const selected = { ...file, path: "/" + source.filename, bytes: source.bytes };
      return Promise.resolve(Response.json({ ...info, ...entry, files: [selected] }));
    });
    const hints = files.map((choice) => (choice === webm ? { ...choice, bytes: null } : choice));
    const choices = await client.readyChoices(
      reversed ? hints.toReversed() : hints,
      controller.signal,
    );
    expect(choices).toEqual([candidate, webm, mkv]);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      root + "user",
      root + "torrents?limit=5000",
      root + "torrents/info/0",
      root + "torrents/info/1",
      root + "torrents/info/2",
    ]);
  },
);

it.each([
  [28, 400, "file-refused"],
  [21, 400, "transfer-limit"],
  [22, 403, "network-refused"],
  [29, 400, "transfer-invalid"],
  [23, 403, "traffic-exhausted"],
  [24, 503, "file-unavailable"],
] as const)(
  "preserves refusal %i on HTTP %i as %s and blocks further hosted writes until reconnect",
  async (errorCode, status, code) => {
    vi.stubGlobal("window", undefined);
    const { signal } = controller;
    respond(
      Response.json(account),
      empty(),
      Response.json({ error_code: errorCode, error: "private detail" }, { status }),
    );
    const client = await connectRemoteDebrid(token, signal);
    if (!client.prepareStep) throw Error("Missing hosted preparation");
    await expect(client.prepareStep(healthy(), signal)).rejects.toMatchObject({
      code,
      message: code,
    });
    await expect(client.prepareStep(healthy(), signal)).rejects.toMatchObject({
      code: "reconcile",
    });
    await expect(client.deliver(candidate, signal)).rejects.toMatchObject({ code: "reconcile" });
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      root + "user",
      root + "torrents?limit=5000",
      root + "torrents/addMagnet",
    ]);
    client.disconnect();

    respond(Response.json(account), empty(), added());
    const next = await connectRemoteDebrid(token, signal);
    if (!next.prepareStep) throw Error("Missing hosted preparation");
    await expect(next.prepareStep(healthy(), signal)).resolves.toMatchObject({ ready: false });
    next.disconnect();
  },
);
