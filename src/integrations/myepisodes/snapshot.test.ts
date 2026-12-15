import { expect, it, vi } from "vitest";
import { getSnapshot } from "./snapshot.ts";

const show = { showid: 7, showname: 'Ink, "Again"', ignored: true, counts: { watched: 3 } };
const other = { showid: 8, showname: "New", ignored: false, counts: { watched: 0 } };
const episode = (n: number, date: string | null) => ({
  showid: 7,
  season: 1,
  episode: n,
  name: "Episode " + String(n),
  airdate: date,
  watched: true,
  ignored: true,
});
function page(data: object[], offset = 0, has_more = false) {
  return Response.json({ data, meta: { limit: 200, offset, has_more } });
}
function server(replies: Response[]) {
  const requests: { url: URL; options: RequestInit }[] = [];
  const transport = async (url: URL, options: RequestInit) => {
    requests.push({ url, options });
    const response = replies.shift();
    if (!response) throw Error("Unexpected request");
    return Promise.resolve(response);
  };
  const pause = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
  return { requests, pause, read: () => getSnapshot("myeps_fixture", transport, pause) };
}
it("uses only fixed-host GETs, rate limits, paginates shows, rebases the episode window and preserves zero-watch and dismissed series", async () => {
  const api = server([
    page([show], 0, true),
    page([other], 1),
    page([episode(1, "1971-03-01"), episode(2, "1971-03-02")], 0, true),
    page([episode(3, "1971-03-02")], 1),
  ]);
  const result = await api.read();
  expect(result.report.complete).toBe(true);
  expect(result.showsCsv).toContain('"Ink, ""Again""",1');
  expect(result.showsCsv).toContain("New,0");
  expect(result.episodesCsv).toContain("1,3,1,Episode 3,1971-03-02");
  expect(result.report.shows.map((s) => [s.showId, s.expected, s.unique])).toEqual([
    [7, 3, 3],
    [8, 0, 0],
  ]);
  expect(api.requests.map((r) => [r.url.pathname, r.url.searchParams.get("offset")])).toEqual([
    ["/v1/me/shows", "0"],
    ["/v1/me/shows", "1"],
    ["/v1/me/episodes", "0"],
    ["/v1/me/episodes", "1"],
  ]);
  for (const { url, options } of api.requests) {
    expect(url.origin).toBe("https://api.myepisodes.com");
    expect(url.href).not.toContain("myeps_fixture");
    expect(options).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: { Authorization: "Bearer myeps_fixture" },
    });
  }
  expect(Object.fromEntries(api.requests[0]?.url.searchParams ?? [])).toMatchObject({
    counts: "true",
    ignored: "all",
  });
  expect(Object.fromEntries(api.requests[2]?.url.searchParams ?? [])).toMatchObject({
    from: "1000-01-01",
    to: "9999-12-31",
    include_pilots: "false",
    include_ignored: "true",
    status: "watched",
    date_basis: "show",
  });
  expect(api.requests[3]?.url.searchParams.get("from")).toBe("1971-03-02");
  expect(api.pause).toHaveBeenCalledTimes(3);
});
it("withholds CSVs for count gaps, duplicate coordinates, ignored discrepancies, undated entries or an unexpected unwatched/acquired result", async () => {
  const e = episode(1, "2000-01-01");
  const api = server([
    page([show]),
    page([
      e,
      e,
      { ...e, episode: 2, ignored: false },
      { ...e, episode: 3, airdate: null },
      { ...e, episode: 4, watched: false, acquired: true },
    ]),
  ]);
  const result = await api.read();
  expect(result.report.complete).toBe(false);
  expect(result.showsCsv).toBeNull();
  expect(result.episodesCsv).toBeNull();
  expect(result.report.issues.map((i) => i.reason)).toEqual(
    expect.arrayContaining([
      "duplicate-episode",
      "ignored-mismatch",
      "undated-episode",
      "unexpected-unwatched",
    ]),
  );
  const gap = await server([page([show]), page([])]).read();
  expect(gap.report.shows[0]).toMatchObject({ expected: 3, unique: 0 });
  expect(gap.report.complete).toBe(false);
});
it("honors retry-after and discards provider error bodies", async () => {
  const api = server([
    new Response("", { status: 429, headers: { "Retry-After": "2" } }),
    page([other]),
    page([]),
  ]);
  expect((await api.read()).report.complete).toBe(true);
  expect(api.pause).toHaveBeenCalledWith(2000);
  await expect(server([new Response("myeps_secret_body", { status: 403 })]).read()).rejects.toThrow(
    /^MyEpisodes returned HTTP 403$/,
  );
});
it("replaces a dense account day with show partitions before the offset cap, then resumes the next date", async () => {
  const date = "2000-12-31";
  const n = 10_000;
  const series = { ...show, counts: { watched: n } };
  const rows = Array.from({ length: n }, (_, i) => episode(i + 1, date));
  const queries: URL[] = [];
  const result = await getSnapshot(
    "myeps_fixture",
    async (url) => {
      queries.push(url);
      if (url.pathname.endsWith("/shows")) return Promise.resolve(page([series]));
      const offset = Number(url.searchParams.get("offset"));
      if (url.searchParams.get("from") === "2001-01-01") return Promise.resolve(page([]));
      const partition = url.searchParams.get("show") === "7";
      return Promise.resolve(
        page(rows.slice(offset, offset + 200), offset, !partition || offset + 200 < rows.length),
      );
    },
    () => Promise.resolve(),
  );
  expect(queries.every((url) => Number(url.searchParams.get("offset")) < 10000)).toBe(true);
  expect(
    queries.some(
      (url) => url.searchParams.get("to") === date && url.searchParams.get("show") === "7",
    ),
  ).toBe(true);
  expect(result.report).toMatchObject({ complete: true, episodeRows: n, uniqueEpisodes: n });
});
it("rejects inconsistent paging, broken chronology and invalid provider data without echoing private fields", async () => {
  const errorPages = [
    [page([], 0, true)],
    [page([show], 1)],
    [page([show]), page([episode(1, "2000-01-03"), episode(2, "2000-01-01")])],
    [page([show]), page([episode(1, null)], 0, true)],
    [page([{ ...show, counts: { watched: "private response" } }])],
    [new Response("not-json-private-echo")],
  ];
  for (const responses of errorPages) {
    await expect(server(responses).read()).rejects.toThrow(/MyEpisodes/);
  }
});
