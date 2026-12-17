import "./check-e2e.ts";

// Opt in only after the ordinary disposable database and consent checks pass.
const env = process.env;
if (
  env.HOST !== "127.0.0.1" ||
  env.PORT !== "4194" ||
  "NITRO_HOST" in env ||
  "NITRO_PORT" in env ||
  "TMDB_API_TOKEN" in env ||
  "CELBOUND_CINEMA" in env
) {
  throw Error("Run pnpm test:cinema with isolated test data and no inherited provider settings.");
}

env.CELBOUND_CINEMA = "1";
env.TMDB_API_TOKEN = "cinema-fixture";

// The built server never forwards requests. Only this episode can complete discovery.
const catalog = "https://api.themoviedb.org/3/";
globalThis.fetch = (input, init) => {
  const request = new Request(input, init);
  if (request.method === "GET") {
    switch (request.url) {
      case catalog + "tv/3111?append_to_response=external_ids":
        return Promise.resolve(
          Response.json({
            id: 3111,
            name: "Sky Courier",
            original_name: "空便",
            first_air_date: "2024-03-01",
            seasons: [{ id: 77, season_number: 1 }],
            external_ids: { id: 3111, imdb_id: "tt1234567" },
          }),
        );
      case catalog + "find/tt1234567?external_source=imdb_id":
        return Promise.resolve(
          Response.json({ tv_results: [{ id: 3111 }], movie_results: [], tv_episode_results: [] }),
        );
      case catalog + "tv/3111/season/1":
        return Promise.resolve(
          Response.json({
            id: 77,
            season_number: 1,
            episodes: [{ id: 31112, season_number: 1, episode_number: 2 }],
          }),
        );
      case "https://torrentio.strem.fun/stream/series/tt1234567:1:2.json":
        return Promise.resolve(
          Response.json({
            streams: [
              {
                infoHash: "a".repeat(40),
                fileIdx: 0,
                behaviorHints: { filename: "Sky Courier 2024 S01E02.webm", videoSize: 751 },
              },
            ],
          }),
        );
    }
  }
  return Promise.reject(Error("Cinema browser tests are offline."));
};
