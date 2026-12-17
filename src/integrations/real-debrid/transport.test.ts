import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { authorize } from "./transport";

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
