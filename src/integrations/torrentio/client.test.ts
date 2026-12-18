import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { discoverEpisode } from "./client";

const series = {
  id: 3111,
  name: "Sky Courier",
  original_name: "空便",
  first_air_date: "2024-03-01",
  seasons: [{ id: 77, season_number: 1 }],
  external_ids: { id: 3111, imdb_id: "tt1234567" },
};
const reverse = { tv_results: [{ id: 3111 }], movie_results: [], tv_episode_results: [] };
const episode = { id: 31112, episode_number: 2, season_number: 1 };
const season = { id: 77, season_number: 1, episodes: [episode] };
const filename = "Sky.Courier.2024.S01E02.1080p.mp4";
const hint = {
  infoHash: "B".repeat(40),
  fileIdx: 2,
  title: "Season 1\n👤 300 💾 1.0 GB",
  sources: ["tracker:https://example.invalid/"],
  behaviorHints: { filename, videoSize: 10_000_000 },
};
const fetchFixture = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv("TMDB_API_TOKEN", "test-token");
  vi.stubGlobal("fetch", fetchFixture.mockReset());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function metadata() {
  fetchFixture
    .mockResolvedValueOnce(Response.json(series))
    .mockResolvedValueOnce(Response.json(reverse))
    .mockResolvedValueOnce(Response.json(season));
}

it("checks the exact catalog episode and reverse IMDb mapping, then discloses only public coordinates", async () => {
  metadata();
  fetchFixture.mockResolvedValueOnce(
    Response.json({
      streams: [hint, { ...hint, infoHash: hint.infoHash.toLowerCase() }],
    }),
  );
  expect(await discoverEpisode(cinemaSelected)).toEqual({
    status: "matches",
    candidates: [
      {
        hash: "b".repeat(40),
        fileIndex: 2,
        filename,
        bytes: 10_000_000,
        seeders: null,
        observedAt: null,
      },
    ],
  });
  expect(
    fetchFixture.mock.calls.map(([url]) => (url instanceof Request ? url.url : String(url))),
  ).toEqual([
    "https://api.themoviedb.org/3/tv/3111?append_to_response=external_ids",
    "https://api.themoviedb.org/3/find/tt1234567?external_source=imdb_id",
    "https://api.themoviedb.org/3/tv/3111/season/1",
    "https://torrentio.strem.fun/stream/series/tt1234567:1:2.json",
  ]);
  expect(fetchFixture.mock.calls[3]?.[1]).toMatchObject({
    headers: { Accept: "application/json" },
    credentials: "omit",
    redirect: "error",
  });
});
it.each([{ season: 0 }, { episode: 0 }, { episodeId: -1 }, { showId: 1.2 }])(
  "rejects specials or invalid coordinates %o before metadata lookup",
  async (input) => {
    expect(await discoverEpisode({ ...cinemaSelected, ...input })).toEqual({ status: "unmapped" });
    expect(fetchFixture).not.toHaveBeenCalled();
  },
);
it.each([
  [{ ...series, id: 17 }],
  [{ ...series, external_ids: { id: 17, imdb_id: "tt1234567" } }],
  [{ ...series, external_ids: { imdb_id: null } }],
  [{ ...series, seasons: [...series.seasons, ...series.seasons] }],
  [{ ...series, seasons: [...series.seasons, { id: 77, season_number: 2 }] }],
  [series, { ...reverse, tv_results: [{ id: 17 }] }],
  [series, { ...reverse, tv_results: [{ id: 3111 }, { id: 17 }] }],
  [series, { ...reverse, movie_results: [{ id: 3111 }] }],
  [series, { ...reverse, tv_season_results: [{ id: 77 }] }],
  [series, reverse, { ...season, id: 3 }],
  [series, reverse, { ...season, season_number: 2 }],
  [series, reverse, { ...season, episodes: [{ ...episode, id: 17 }] }],
  [series, reverse, { ...season, episodes: [{ ...episode, episode_number: 14 }] }],
  [series, reverse, { ...season, episodes: [{ ...episode, season_number: 2 }] }],
  [series, reverse, { ...season, episodes: [episode, episode] }],
  [series, reverse, { ...season, episodes: [episode, { ...episode, episode_number: 14 }] }],
])("stops before discovery when catalog identities conflict %#", async (...responses) => {
  for (const body of responses) fetchFixture.mockResolvedValueOnce(Response.json(body));
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "unmapped" });
  expect(fetchFixture).toHaveBeenCalledTimes(responses.length);
});
it("never falls back to arbitrary files, URLs, ambiguous packs, or contradictory duplicates", async () => {
  metadata();
  const other = { ...hint, infoHash: "c".repeat(40) };
  fetchFixture.mockResolvedValueOnce(
    Response.json({
      streams: [
        hint,
        { ...hint, behaviorHints: { filename: "Sky.Courier.2024.S01E01.mp4" } },
        other,
        { ...other, behaviorHints: { filename, videoSize: 44 } },
        { ...hint, fileIdx: -1 },
        { ...hint, fileIdx: undefined },
        { ...hint, infoHash: "bad" },
        { ...hint, fileIdx: 3, url: "https://example.invalid/" },
        { ...hint, fileIdx: 4, externalUrl: "https://example.invalid/" },
        { ...hint, fileIdx: 5, ytId: "embed" },
        { ...hint, fileIdx: 6, behaviorHints: undefined, title: filename },
        { ...hint, fileIdx: 7, behaviorHints: { filename: "Sky.Courier.2024.S01E01-E04.mp4" } },
        { ...hint, fileIdx: 8, title: "Sky Courier S01E03" },
        { ...hint, fileIdx: 9, title: "<script>alert()</script>" },
      ],
    }),
  );
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "empty" });
});
it("keeps a clean file without a size, ignores display numbers and rejects its invalid neighbor", async () => {
  metadata();
  fetchFixture.mockResolvedValueOnce(
    Response.json({
      streams: [null, { ...hint, behaviorHints: { filename } }],
    }),
  );
  expect(await discoverEpisode(cinemaSelected)).toMatchObject({
    status: "matches",
    candidates: [{ bytes: null, seeders: null, observedAt: null }],
  });
});
it.each([
  new Response("secret", { status: 429 }),
  new Response("secret", { status: 503 }),
  new Response('{"streams":[]}'),
  new Response("bad payload", { headers: { "Content-Type": "application/json" } }),
  Response.json({ streams: Array.from({ length: 501 }, () => null) }),
  Response.json({ streams: [hint], extra: "a".repeat(1_100_000) }),
  Response.json({ error: "secret" }),
])("reports a bounded failure without provider details %#", async (response) => {
  metadata();
  fetchFixture.mockResolvedValueOnce(response);
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "unavailable" });
});
it("does not continue after cancellation or retry a failed provider", async () => {
  const controller = new AbortController();
  fetchFixture.mockImplementationOnce(() => {
    controller.abort();
    return Promise.resolve(Response.json(series));
  });
  expect(await discoverEpisode(cinemaSelected, controller.signal)).toEqual({ status: "cancelled" });
  expect(fetchFixture).toHaveBeenCalledOnce();
  expect(await discoverEpisode(cinemaSelected, controller.signal)).toEqual({ status: "cancelled" });
  expect(fetchFixture).toHaveBeenCalledOnce();
  metadata();
  fetchFixture.mockRejectedValueOnce(new TypeError("private"));
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "unavailable" });
  expect(fetchFixture).toHaveBeenCalledTimes(5);
});
it.each([
  "Season 2",
  "S02",
  "S01E02-03",
  "S01E02E03",
  "Split Cour 2",
  "Part 2",
  "Episode 3",
  "Special",
  "1x03",
  "S01E02 Trailer",
])("rejects contradictory index description %s", async (description) => {
  metadata();
  fetchFixture.mockResolvedValueOnce(Response.json({ streams: [{ ...hint, description }] }));
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "empty" });
});
it("rejects a malformed public identifier without issuing a follow-up request", async () => {
  fetchFixture.mockResolvedValueOnce(
    Response.json({ ...series, external_ids: { imdb_id: "tt1234567?secret" } }),
  );
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "unavailable" });
  expect(fetchFixture).toHaveBeenCalledOnce();
});
it("preserves a valid explicit file in a season pack without admitting a sibling", async () => {
  metadata();
  fetchFixture.mockResolvedValueOnce(
    Response.json({
      streams: [
        { ...hint, fileIdx: 1, behaviorHints: { filename: "Sky.Courier.2024.S01E01.mp4" } },
        { ...hint, title: "Season 1 S01E02" },
      ],
    }),
  );
  expect(await discoverEpisode(cinemaSelected)).toMatchObject({
    status: "matches",
    candidates: [{ fileIndex: 2 }],
  });
});

it("discards an out-of-range file index without losing the last usable pack entry", async () => {
  metadata();
  fetchFixture.mockResolvedValueOnce(
    Response.json({
      streams: [
        { ...hint, fileIdx: 500 },
        { ...hint, fileIdx: 499 },
        { ...hint, fileIdx: Number.MAX_SAFE_INTEGER },
      ],
    }),
  );
  expect(await discoverEpisode(cinemaSelected)).toMatchObject({
    status: "matches",
    candidates: [{ fileIndex: 499 }],
  });
});

it.each(["title", "description", "name"] as const)(
  "rejects an entire indexed file if one duplicate conflicts on %s",
  async (field) => {
    metadata();
    const conflict = {
      ...hint,
      infoHash: hint.infoHash.toLowerCase(),
      [field]: "Sky Courier S01E03",
    };
    fetchFixture.mockResolvedValueOnce(
      Response.json({ streams: [hint, conflict, { ...hint, fileIdx: 3 }] }),
    );
    expect(await discoverEpisode(cinemaSelected)).toMatchObject({
      status: "matches",
      candidates: [{ fileIndex: 3 }],
    });
  },
);

it("rejects conflicting episode, filename and size even when the label itself fails", async () => {
  metadata();
  const selected = { ...hint, fileIdx: 0, title: "Season 1 S01E02" };
  const wrong = {
    ...selected,
    title: "Season 1 S01E03",
    behaviorHints: { filename: "Sky.Courier.2024.S01E03.1080p.mp4", videoSize: 12_000_000 },
  };
  fetchFixture.mockResolvedValueOnce(Response.json({ streams: [wrong, selected] }));
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "empty" });
});

it.each([
  "Sky_Courier_2024_S01E03.mp4",
  "Sky_Courier_Season_02_Episode_02",
  "Sky_Courier_S01E02_Sample",
  "Sky Courier Episode 02-03",
  "Sky Courier S01E02 & 03",
  "Sky Courier Ep_02_to_03",
  "Sky Courier E02–03",
  "Sky Courier S01E02/03",
  "Sky Courier S01E02,03",
])("rejects a conflicting or multi-episode release label %s", async (title) => {
  metadata();
  fetchFixture.mockResolvedValueOnce(Response.json({ streams: [{ ...hint, title }] }));
  expect(await discoverEpisode(cinemaSelected)).toEqual({ status: "empty" });
});

it("keeps a matching label with separators and numeric video metadata", async () => {
  metadata();
  const title = "Sky_Courier_2024_S01E02 - 1080p";
  fetchFixture.mockResolvedValueOnce(Response.json({ streams: [{ ...hint, title }] }));
  expect(await discoverEpisode(cinemaSelected)).toMatchObject({
    status: "matches",
    candidates: [{ fileIndex: 2 }],
  });
});

it.each([
  ["The Old Hangar", "matches"],
  ["Departure", "empty"],
  [null, "empty"],
  [false, "empty"],
] as const)(
  "checks a yearless release against only the mapped episode's title (%s)",
  async (name, status) => {
    const named = "Sky.Courier.S01E02.The.Old.Hangar.720p.WEB-DL.x264-IA.mp4";
    fetchFixture
      .mockResolvedValueOnce(Response.json(series))
      .mockResolvedValueOnce(Response.json(reverse))
      .mockResolvedValueOnce(
        Response.json({
          ...season,
          episodes: [
            { ...episode, id: 31111, episode_number: 1, name: "The Old Hangar" },
            { ...episode, name },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          streams: [{ ...hint, behaviorHints: { filename: named } }],
        }),
      );
    expect((await discoverEpisode(cinemaSelected)).status).toBe(status);
  },
);

it.each(["1.5 GB", "800 MB", "2 GiB"])(
  "distinguishes the size %s from an episode range",
  async (size) => {
    metadata();
    fetchFixture.mockResolvedValueOnce(
      Response.json({ streams: [{ ...hint, title: "Sky Courier S01E02 - " + size }] }),
    );
    expect((await discoverEpisode(cinemaSelected)).status).toBe("matches");
  },
);

it("reports only the first five provider decisions after checking every hint for conflicts", async () => {
  metadata();
  const emit = vi.fn();
  fetchFixture.mockResolvedValueOnce(
    Response.json({
      streams: [
        hint,
        { ...hint, fileIdx: 3, behaviorHints: { filename: "Sky.Courier.2024.S01E02.mkv" } },
        { ...hint, fileIdx: 3, behaviorHints: { filename: "Sky.Courier.2024.S01E02.mkv" } },
        { ...hint, fileIdx: 4, behaviorHints: { filename: "Sky.Courier.2024.S01E03.webm" } },
        { url: "https://invalid.example/never" },
        { ...hint, title: "S01E09" },
        { ...hint, fileIdx: 5 },
      ],
    }),
  );
  const result = await discoverEpisode(cinemaSelected, undefined, emit);
  expect(result).toMatchObject({
    status: "matches",
    candidates: [{ fileIndex: 3 }, { fileIndex: 5 }],
  });
  expect(emit.mock.calls).toEqual([
    [
      {
        total: 7,
        accepted: 2,
        candidates: [
          { rank: 1, container: "mp4", resolution: "1080p", reason: "conflict" },
          { rank: 2, container: "mkv", resolution: "other", reason: "accepted" },
          { rank: 3, container: "mkv", resolution: "other", reason: "duplicate" },
          { rank: 4, container: "webm", resolution: "other", reason: "coordinates" },
          { rank: 5, container: "other", resolution: "other", reason: "invalid" },
        ],
      },
    ],
  ]);
});

it("distinguishes plausible matches rejected for unknown metadata from missing identity", async () => {
  const emit = vi.fn();
  const streams = [
    "Sky.Courier.S01E02.The.Old.Hangar.1080p.unrecognized.mkv",
    "Sky.Courier.S01E02.The.New.Hangar.MKV",
    "Another.Show.S01E02.The.Old.Hangar.mp4",
    "Sky.Courier.S01E02.The.Old.Hangar.avi",
    "Sky.Courier.S01E02-03.The.Old.Hangar.mkv",
  ].map((filename, fileIdx) => ({ ...hint, fileIdx, behaviorHints: { filename } }));
  for (const response of [
    series,
    reverse,
    { ...season, episodes: [{ ...episode, name: "The Old Hangar" }] },
    { streams },
  ])
    fetchFixture.mockResolvedValueOnce(Response.json(response));
  expect(await discoverEpisode(cinemaSelected, undefined, emit)).toEqual({ status: "empty" });
  expect(emit.mock.calls).toEqual([
    [
      {
        total: 5,
        accepted: 0,
        candidates: [
          { rank: 1, container: "mkv", resolution: "1080p", reason: "metadata" },
          { rank: 2, container: "mkv", resolution: "other", reason: "title" },
          { rank: 3, container: "mp4", resolution: "other", reason: "series" },
          { rank: 4, container: "other", resolution: "other", reason: "unsupported" },
          { rank: 5, container: "mkv", resolution: "other", reason: "ambiguous" },
        ],
      },
    ],
  ]);
});

const standalone = { ...hint, title: filename };
const metadataLine = "👤 12 💾 1.25 GB";
async function discoverFile(
  streams: (typeof standalone & { description?: string; name?: string })[],
) {
  metadata();
  fetchFixture.mockResolvedValueOnce(Response.json({ streams }));
  const result = await discoverEpisode(cinemaSelected);
  if (result.status !== "matches" || result.candidates.length !== 1)
    throw Error("Expected the original ready-file hint");
  return result.candidates[0];
}

it.each([
  [{ title: filename + "\n" + metadataLine }, 12],
  [{ description: filename + "\r\n👤 5 💾 720 MB ⚙️ Index" }, 5],
  [{ title: filename + "\n👤 142 💾 1.27 GB ⚙️ Index\n🇺🇸 🇪🇸" }, 142],
  [{ title: metadataLine, description: metadataLine }, 12],
  [{ title: "👤 0 💾 750 MB" }, 0],
] as const)("retains the reported count separately from dated health %#", async (label, count) => {
  const source = { ...standalone, ...label };
  expect(await discoverFile([source, { ...source }])).toEqual({
    hash: "b".repeat(40),
    fileIndex: 2,
    filename,
    bytes: 10_000_000,
    seeders: null,
    observedAt: null,
    reportedSeeders: count,
  });
});

it.each([
  { name: metadataLine },
  { title: filename + " " + metadataLine },
  { title: "12 seeders 💾 1.25 GB" },
  { title: "👤 12" },
  { title: "👤 12\n💾 1.25 GB" },
  { title: "👤 12.5 💾 1.25 GB" },
  { title: "👤 -12 💾 1.25 GB" },
  { title: "👤 12k 💾 1.25 GB" },
  { title: "👤 9007199254740992 💾 1.25 GB" },
  { title: "👤 １２ 💾 1.25 GB" },
  { title: "👤 12 💾 unknown" },
  { title: "👤 12 💾 0 GB" },
  { title: "👤 12 💾 " + "1".repeat(400) + " GB" },
  { title: metadataLine + " 75" },
  { title: metadataLine + " 👤 99" },
  { title: metadataLine, description: "👤 13 💾 1.25 GB" },
  { title: metadataLine + "\n👤 ? 💾 1.25 GB" },
  { title: metadataLine + "\n👤 9 💾 1.25 GB" },
  { title: "Sky.Courier.S01.COMPLETE\n" + metadataLine },
  { title: "Sky_Courier_Season_Pack\n" + metadataLine },
  { title: "Sky Courier Season 1\n" + metadataLine },
  { title: "📂 Sky Courier\n" + metadataLine },
])("keeps the ready hint without ambiguous, malformed or pack counts %#", async (label) => {
  expect(await discoverFile([{ ...standalone, ...label }])).not.toHaveProperty("reportedSeeders");
});

it("checks conflicting counts and pack siblings before filtering by episode", async () => {
  const valid = { ...standalone, title: metadataLine };
  for (const other of [
    standalone,
    { ...standalone, title: "👤 30 💾 1.25 GB" },
    { ...standalone, title: "👤 ? 💾 1.25 GB" },
    {
      ...valid,
      fileIdx: 1,
      behaviorHints: { ...hint.behaviorHints, filename: "Sky.Courier.2024.S01E01.mp4" },
    },
  ]) {
    for (const streams of [
      [valid, other],
      [other, valid],
    ])
      expect(await discoverFile(streams)).not.toHaveProperty("reportedSeeders");
  }
});
