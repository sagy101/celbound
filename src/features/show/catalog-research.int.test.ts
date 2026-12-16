import { afterEach, beforeEach, expect, it, vi } from "vitest";
import show from "../../../tests/fixtures/tmdb/show.json";
import season from "../../../tests/fixtures/tmdb/season.json";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows, watchStates } from "../../db/schema";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { researchEvent } from "../research/events";
import { changeResearch, researchStatus } from "../research/store.server";
import { refreshShow } from "./server";

setupSuiteDatabase("research-catalog-");

function start() {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: false,
    interactions: false,
    days: 90,
  });
}
function catalog(count: number, date = "2020-01-01") {
  const send = vi.fn((url: URL) =>
    Promise.resolve(
      Response.json(
        url.pathname.endsWith("/season/1")
          ? {
              season_number: 1,
              episodes: Array.from({ length: count }, (_, i) => ({
                ...season.episodes[0],
                id: i + 1,
                season_number: 1,
                episode_number: i + 1,
                air_date: date,
                runtime: 22,
              })),
            }
          : { ...show, id: 1, seasons: [{ season_number: 1, episode_count: count }] },
      ),
    ),
  );
  vi.stubGlobal("fetch", send);
  return send;
}
beforeEach(() => {
  vi.stubEnv("TMDB_API_TOKEN", "fictional");
  const db = getDatabase();
  const at = "2020-01-01T00:00:00.000Z";
  db.insert(shows)
    .values({
      tmdbId: 1,
      name: "Original",
      originalName: "Original",
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: at,
      refreshedAt: at,
      lastActivityAt: at,
    })
    .run();
  db.insert(episodes)
    .values({
      tmdbId: 1,
      showId: 1,
      seasonNumber: 1,
      episodeNumber: 1,
      name: "First",
      runtime: 22,
      airDate: "2020-01-01",
    })
    .run();
  db.insert(watchStates)
    .values({ episodeId: 1, watched: true, source: "manual", changedAt: at })
    .run();
});
afterEach(() => {
  vi.unstubAllGlobals();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});

it("records a reopened series and schedule correction independently of new watches", async () => {
  start();
  const unchanged = catalog(1);
  await refreshShow(1);
  expect(unchanged).toHaveBeenCalledTimes(2);
  expect(researchStatus().count).toBe(0);
  catalog(2);
  await refreshShow(1);
  await refreshShow(1);
  catalog(2, "2020-01-02");
  await refreshShow(1);
  const stored = getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)).payload);
  expect(stored).toMatchObject([
    {
      kind: "tracking",
      gesture: "catalog",
      changes: [],
      priorWatches: 1,
      watched: 1,
      regular: 2,
      aired: 2,
      backlog: 1,
      catalogBefore: { regular: 1, aired: 1, backlog: 0, ended: true },
    },
    {
      gesture: "catalog",
      changes: [],
      latestAirDate: "2020-01-02",
      catalogBefore: { regular: 2, aired: 2, backlog: 1 },
    },
  ]);
});

it("does not carry delayed metadata across research intervals", async () => {
  const first = start();
  catalog(2);
  const pending = refreshShow(1);
  changeResearch({ action: "stop", revision: first.revision });
  start();
  expect((await pending).episodes).toHaveLength(2);
  expect(researchStatus().count).toBe(0);
});
