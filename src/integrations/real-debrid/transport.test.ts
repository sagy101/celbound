import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { authorize, failureSchema } from "./transport";

const request = vi.fn<typeof fetch>();
const signal = new AbortController().signal;
const root = "https://api.real-debrid.com/rest/1.0/";
const id = "new_1-A";
const add = "torrents/addMagnet";
const select = "torrents/selectFiles/" + id;
const magnet = "magnet:?xt=urn:btih:" + "a1".repeat(20);
const files = String(Number.MAX_SAFE_INTEGER);
const link = "https://real-debrid.com/d/fixture";

beforeEach(() => {
  vi.stubGlobal("fetch", request);
  request.mockResolvedValueOnce(Response.json({ type: "premium", premium: 7200 }));
});
afterEach(() => {
  request.mockReset();
  vi.unstubAllGlobals();
});

it("sends exactly one hash and one file ID, adding Remote Traffic only to issuance", async () => {
  const session = await authorize("fixture", signal, "remote");
  try {
    request
      .mockResolvedValueOnce(Response.json({ id }, { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({}));
    const added = await session.api(signal, add, z.object({ id: z.string() }), { magnet }, 201);
    expect(added.data).toEqual({ id });
    const selected = await session.api(signal, select, z.null(), { files }, 204);
    expect(selected.data).toBeNull();
    await session.api(signal, "unrestrict/link", z.object({}), { link });

    const writes = request.mock.calls.slice(1).map(([url, options]) => {
      expect(options).toMatchObject({
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      if (!(options?.body instanceof URLSearchParams)) throw Error("Missing form");
      return [url, [...options.body]];
    });
    expect(writes).toEqual([
      [root + add, [["magnet", magnet]]],
      [root + select, [["files", files]]],
      [
        root + "unrestrict/link",
        [
          ["link", link],
          ["remote", "1"],
        ],
      ],
    ]);
  } finally {
    session.disconnect();
  }
});

it("rejects noncanonical preparation requests before any account write", async () => {
  const session = await authorize("fixture", signal, "remote");
  const denied: [string, Record<string, string> | undefined, number][] = [
    [add, undefined, 201],
    [add, { magnet }, 200],
    [add, { magnet, remote: "1" }, 201],
    [add, { magnet: magnet + "&dn=title" }, 201],
    [add, { magnet: magnet.slice(0, -1) }, 201],
    [add, { magnet: magnet + "a" }, 201],
    [add, { magnet: magnet.replace("a1", "A1") }, 201],
    [add, { magnet: magnet.replace("a1", "g1") }, 201],
    [add, { link: magnet }, 201],
    [add + "?remote=1", { magnet }, 201],
    [select, undefined, 204],
    [select, { files }, 200],
    [select, { files, remote: "1" }, 204],
    [select, { file: files }, 204],
    ["torrents/delete/" + id, { files }, 204],
    ["unrestrict/link", { link }, 201],
  ];
  for (const value of ["", "all", "1,2", "0", "-1", "01", " 1", "1.0", "1e1", "9007199254740992"])
    denied.push([select, { files: value }, 204]);
  for (const value of ["", "a".repeat(129), "../id", "one/two", "id?x", "id#extra", "id%2F"])
    denied.push(["torrents/selectFiles/" + value, { files }, 204]);
  try {
    for (const [path, fields, status] of denied)
      await expect(async () =>
        session.api(signal, path, z.null(), fields, status),
      ).rejects.toMatchObject({
        code: "unsupported",
      });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    session.disconnect();
  }
});

it("rejects a successful HTTP status other than the expected creation or selection status", async () => {
  const session = await authorize("fixture", signal, "remote");
  try {
    request.mockResolvedValueOnce(Response.json(null)).mockResolvedValueOnce(Response.json(null));
    await expect(session.api(signal, add, z.null(), { magnet }, 201)).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(session.api(signal, select, z.null(), { files: "1" }, 204)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    session.disconnect();
  }
});

const refusal = { error_code: 35, error: "untrusted provider text " + link };
async function account(mode: "remote" | "browser" = "remote") {
  const session = await authorize("fixture", signal, mode);
  onTestFinished(() => {
    session.disconnect();
  });
  const create = (operation = signal) =>
    session.api(operation, add, z.object({ id: z.string() }), { magnet }, 201);
  return { session, create };
}

it.each([
  [400, 28, "file-refused"],
  [451, 35, "file-refused"],
  [400, 21, "transfer-limit"],
  [403, 36, "transfer-limit"],
  [403, 22, "network-refused"],
  [400, 29, "transfer-invalid"],
  [400, 30, "transfer-invalid"],
  [403, 23, "traffic-exhausted"],
  [503, 24, "file-unavailable"],
] as const)(
  "maps only the numeric hosted add refusal on HTTP %i, code %i",
  async (status, number, code) => {
    const { session, create } = await account();
    request.mockResolvedValueOnce(Response.json({ ...refusal, error_code: number }, { status }));
    await expect(create()).rejects.toMatchObject({ code, message: code });
    expect(failureSchema.parse(code)).toBe(code);
    expect(session.signal.aborted).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  },
);

const json = { "Content-Type": "application/json" };
it.each([
  Response.json({ error_code: 33 }, { status: 400 }),
  Response.json({ error_code: "35" }, { status: 400 }),
  Response.json({ error_code: 28.5 }, { status: 400 }),
  Response.json({ error: "file_not_allowed" }, { status: 400 }),
  Response.json({ ...refusal, id }, { status: 400 }),
  Response.json({ error_code: 28, error: "x".repeat(5000) }, { status: 400 }),
  new Response(JSON.stringify(refusal), { status: 400 }),
  new Response("{bad json", { status: 503, headers: json }),
  Response.json(refusal, { status: 200 }),
  Response.json(refusal, { status: 201 }),
  Response.json(refusal, { status: 302 }),
])("keeps an ambiguous magnet write unavailable for reconciliation %#", async (response) => {
  const { create } = await account();
  request.mockResolvedValueOnce(response);
  await expect(create()).rejects.toMatchObject({ code: "unavailable", message: "unavailable" });
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  Response.json(refusal, { status: 401 }),
  Response.json({ error_code: 9 }, { status: 403 }),
  new Response("untrusted", { status: 403, headers: json }),
])("retains authorization failure and disconnect for invalid credentials %#", async (response) => {
  const { session, create } = await account();
  request.mockResolvedValueOnce(response);
  await expect(create()).rejects.toMatchObject({ code: "authorization", message: "authorization" });
  expect(session.signal.aborted).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

it("keeps cooldown priority even when a 429 contains a known refusal", async () => {
  const { create } = await account();
  request.mockResolvedValueOnce(
    Response.json(refusal, { status: 429, headers: { "Retry-After": "60" } }),
  );
  await expect(create()).rejects.toMatchObject({ code: "rate-limit" });
  await expect(async () => create()).rejects.toMatchObject({ code: "rate-limit" });
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([400, 403])("preserves cancellation for a known HTTP %i refusal", async (status) => {
  const { session, create } = await account();
  const operation = new AbortController();
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        operation.abort();
        controller.enqueue(new TextEncoder().encode(JSON.stringify(refusal)));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  request.mockResolvedValueOnce(new Response(stream, { status, headers: json }));
  await expect(create(operation.signal)).rejects.toMatchObject({ code: "cancelled" });
  expect(session.signal.aborted).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  [403, "AbortError", "authorization"],
  [403, "TimeoutError", "authorization"],
  [400, "AbortError", "cancelled"],
  [400, "TimeoutError", "timeout"],
] as const)("handles an unreadable HTTP %i body after %s", async (status, reason, code) => {
  const { session, create } = await account();
  const operation = new AbortController();
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const error = new DOMException("Interrupted", reason);
        operation.abort(error);
        controller.error(error);
      },
    },
    { highWaterMark: 0 },
  );
  request.mockResolvedValueOnce(new Response(stream, { status, headers: json }));
  await expect(create(operation.signal)).rejects.toMatchObject({ code });
  expect(session.signal.aborted).toBe(status === 403);
  expect(request).toHaveBeenCalledTimes(2);
});

it("keeps known codes on other hosted endpoints on the original failure path", async () => {
  const { session } = await account();
  request.mockImplementation(() => Promise.resolve(Response.json(refusal, { status: 400 })));
  await expect(session.api(signal, select, z.null(), { files }, 204)).rejects.toMatchObject({
    code: "unavailable",
  });
  await expect(
    session.api(signal, "unrestrict/link", z.object({}), { link }),
  ).rejects.toMatchObject({ code: "unavailable" });
  await expect(
    session.api(signal, "torrents?limit=5000", z.array(z.object({}))),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(request).toHaveBeenCalledTimes(4);
});

it("preserves browser-side add failures", async () => {
  vi.stubGlobal("window", { isSecureContext: true, location: new URL("https://tracker.example") });
  const { create } = await account("browser");
  request.mockResolvedValueOnce(Response.json(refusal, { status: 400 }));
  await expect(create()).rejects.toMatchObject({ code: "unavailable" });
  expect(request).toHaveBeenCalledTimes(2);
});
