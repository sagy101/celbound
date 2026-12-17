import "./check-e2e.ts";
import { remoteRelease } from "./remote-cinema-fixture.ts";

// Opt in only after the ordinary disposable database and consent checks pass.
const env = process.env;
if (
  env.HOST !== "127.0.0.1" ||
  (env.PORT !== "4194" && env.PORT !== "0") ||
  "NITRO_HOST" in env ||
  "NITRO_PORT" in env ||
  "TMDB_API_TOKEN" in env ||
  "CELBOUND_CINEMA" in env ||
  "CELBOUND_CINEMA_ORIGIN" in env
) {
  throw Error("Run pnpm test:cinema with isolated test data and no inherited provider settings.");
}

env.CELBOUND_CINEMA = "1";
// The hosted test owns a second database and lets the OS reserve a free port.
if (env.PORT === "0") env.CELBOUND_CINEMA_ORIGIN = "https://celbound.example";
env.TMDB_API_TOKEN = "cinema-fixture";

// The built server never forwards requests. Only the two fictional episodes can complete discovery.
const matroska = env.E2E_CINEMA_MKV === "1";
const sky = remoteRelease(matroska);
const catalog = "https://api.themoviedb.org/3/";
globalThis.fetch = (input, init) => {
  const request = new Request(input, init);
  if (request.method === "GET") {
    switch (request.url) {
      case catalog + "tv/3222?append_to_response=external_ids":
        return Promise.resolve(
          Response.json({
            id: 3222,
            name: "Lantern Post",
            original_name: "Lantern Post",
            first_air_date: "2025-03-01",
            seasons: [{ id: 88, season_number: 1 }],
            external_ids: { id: 3222, imdb_id: "tt7654321" },
          }),
        );
      case catalog + "find/tt7654321?external_source=imdb_id":
        return Promise.resolve(
          Response.json({ tv_results: [{ id: 3222 }], movie_results: [], tv_episode_results: [] }),
        );
      case catalog + "tv/3222/season/1":
        return Promise.resolve(
          Response.json({
            id: 88,
            season_number: 1,
            episodes: [{ id: 32222, season_number: 1, episode_number: 2, name: "Lantern Bay" }],
          }),
        );
      case "https://torrentio.strem.fun/stream/series/tt7654321:1:2.json":
        return Promise.resolve(
          Response.json({
            streams: [
              {
                infoHash: "b".repeat(40),
                fileIdx: 0,
                behaviorHints: { filename: "Lantern Post 2025 S01E02 1080p.webm", videoSize: 751 },
              },
              {
                infoHash: "c".repeat(40),
                fileIdx: 0,
                behaviorHints: { filename: "Lantern Post 2025 S01E02 720p.webm", videoSize: 751 },
              },
            ],
          }),
        );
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
            episodes: [
              {
                id: 31112,
                season_number: 1,
                episode_number: 2,
                ...(matroska ? { name: "The Old Hangar" } : {}),
              },
            ],
          }),
        );
      case "https://torrentio.strem.fun/stream/series/tt1234567:1:2.json":
        return Promise.resolve(
          Response.json({
            streams: [
              {
                infoHash: sky.hash,
                fileIdx: 0,
                ...(env.E2E_CINEMA_PREPARE === "1" && {
                  title: sky.filename + "\n👤 12 💾 1.3 GB ⚙️ Example",
                }),
                behaviorHints: { filename: sky.filename, videoSize: sky.bytes },
              },
            ],
          }),
        );
    }
  }
  return Promise.reject(Error("Cinema browser tests are offline."));
};
