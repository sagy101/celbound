import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { animeByIds, seasonalLineup } from "../integrations/anilist/client";
import fall from "../../tests/fixtures/discover/fall.json";
beforeEach(() => {
  vi.stubEnv("ANILIST_ENABLED", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("retrieves all seasonal pages, drops duplicate ids, and shares concurrent requests", async () => {
  const first = fall.data.Page.media[0],
    second = fall.data.Page.media[1];
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ data: { Page: { media: [first], pageInfo: { hasNextPage: true } } } }),
    )
    .mockResolvedValueOnce(
      Response.json({
        data: { Page: { media: [first, second], pageInfo: { hasNextPage: false } } },
      }),
    );
  vi.stubGlobal("fetch", transport);
  const season = { name: "SPRING", year: 2090 } satisfies Parameters<typeof seasonalLineup>[0];
  const [a, b] = await Promise.all([seasonalLineup(season), seasonalLineup(season)]);
  expect(a.map((m) => m.id)).toEqual([first?.id, second?.id]);
  expect(b).toEqual(a);
  expect(transport).toHaveBeenCalledTimes(2);
});
it("rejects an upstream outage, bad pagination or a looping response and permits retry", async () => {
  const season = { name: "SUMMER", year: 2090 } satisfies Parameters<typeof seasonalLineup>[0];
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ data: { Page: { media: [] } } }))
    .mockResolvedValueOnce(
      Response.json({ data: { Page: { media: [], pageInfo: { hasNextPage: true } } } }),
    )
    .mockResolvedValueOnce(Response.json(fall));
  vi.stubGlobal("fetch", transport);
  await expect(seasonalLineup(season)).rejects.toThrow(/429/);
  await expect(seasonalLineup(season)).rejects.toThrow(/pagination/);
  await expect(seasonalLineup(season)).rejects.toThrow(/repeated/);
  expect((await seasonalLineup(season)).length).toBeGreaterThan(0);
});

it("overlaps up to three library batches, shares requests and preserves the original order", async () => {
  const ids = Array.from({ length: 151 }, (_, index) => index + 100001);
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  let count = 0;
  const transport = vi.fn<typeof fetch>(async () => {
    const index = count++;
    if (!index) await gate;
    return Response.json({
      data: { Page: { media: [{ ...fall.data.Page.media[0], id: 100001 + 50 * index }] } },
    });
  });
  vi.stubGlobal("fetch", transport);
  const results = Promise.all([animeByIds(ids), animeByIds(ids.toReversed())]);
  const immediate = count;
  release();
  const [a, b] = await results;
  expect(immediate).toBe(3);
  expect(a.map((c) => c.id)).toEqual([100001, 100051, 100101, 100151]);
  expect(b).toEqual(a);
  expect(transport).toHaveBeenCalledTimes(4);
});
it("stops before the next library batch group when the provider is overloaded", async () => {
  const transport = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 429 })));
  vi.stubGlobal("fetch", transport);
  await expect(animeByIds(Array.from({ length: 201 }, (_, i) => 200001 + i))).rejects.toThrow(
    /429/,
  );
  expect(transport).toHaveBeenCalledTimes(3);
});

it("shares the three-request library limit across different issues", async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const transport = vi.fn<typeof fetch>(async () => {
    await gate;
    return Response.json({ data: { Page: { media: [] } } });
  });
  vi.stubGlobal("fetch", transport);
  const load = (start: number) =>
    animeByIds(Array.from({ length: 125 }, (_, index) => index + start));
  const both = Promise.all([load(310000), load(320000)]);
  const started = transport.mock.calls.length;
  release();
  await both;
  expect(started).toBe(3);
  expect(transport).toHaveBeenCalledTimes(6);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("fills a free library slot before the slowest request finishes, in original ballot order", async () => {
  const first = deferred();
  let calls = 0;
  const transport = vi.fn<typeof fetch>(async () => {
    const index = calls++;
    if (index === 0) await first.promise;
    return Response.json({
      data: { Page: { media: [{ ...fall.data.Page.media[0], id: 400001 + 50 * index }] } },
    });
  });
  vi.stubGlobal("fetch", transport);
  const result = animeByIds(Array.from({ length: 151 }, (_, i) => 400001 + i));
  try {
    await vi.waitFor(
      () => {
        expect(calls).toBe(4);
      },
      { timeout: 500 },
    );
  } finally {
    first.resolve();
  }
  expect((await result).map((a) => a.id)).toEqual([400001, 400051, 400101, 400151]);
});

it("stops filling freed slots when a sibling request failed", async () => {
  const blocked = deferred();
  const transport = vi
    .fn<typeof fetch>(async () => {
      await blocked.promise;
      return Response.json({ data: { Page: { media: [] } } });
    })
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", transport);
  const ids = Array.from({ length: 301 }, (_, i) => 500001 + i);
  await expect(animeByIds(ids)).rejects.toThrow(/429/);
  blocked.resolve();
  await animeByIds(ids.slice(50, 150));
  expect(transport).toHaveBeenCalledTimes(3);
});
