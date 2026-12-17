import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { test } from "node:test";
import config from "../playwright.cinema.config.ts";

// Exercise Playwright's actual preload in a child, replacing only the app entry.
function probe(script: string, wrap = true) {
  const server = config.webServer;
  assert.ok(server && !Array.isArray(server));
  const [node, flag, module, entry] = server.command.split(" ");
  assert.equal(node, "node");
  assert.equal(flag, "--import");
  assert.ok(module);
  assert.equal(entry, ".output/server/index.mjs");
  const command = [
    ...(wrap ? ["scripts/test-auth-config.ts", process.execPath] : []),
    "--input-type=module",
    "-e",
    `Object.assign(process.env, ${JSON.stringify(server.env)});\n` +
      script.replace("PRELOAD", `await import("${module}")`),
  ];
  return spawnSync(process.execPath, command, {
    encoding: "utf8",
    timeout: 10000,
    env: {
      PATH: dirname(process.execPath),
      DATA_DIR: "/fixture/private",
      CELBOUND_CINEMA: "0",
      CELBOUND_CINEMA_ORIGIN: "https://private.invalid",
      TMDB_API_TOKEN: "private",
      ANILIST_ENABLED: "1",
      REAL_DEBRID_API_TOKEN: "private",
    },
  });
}

void test("serves only the fictional series, reverse lookup, season and exact stream offline", () => {
  const result = probe(`
    import assert from "node:assert/strict";
    globalThis.fetch = () => { throw Error("Unexpected network access"); };
    PRELOAD;
    assert.equal(process.env.CELBOUND_CINEMA,"1");
    assert.equal(process.env.CELBOUND_CINEMA_ORIGIN,undefined);
    assert.equal(process.env.TMDB_API_TOKEN,"cinema-fixture");
    assert.equal(process.env.ANILIST_ENABLED,undefined);
    assert.equal(process.env.REAL_DEBRID_API_TOKEN,undefined);
    const prefix = "https://api.themoviedb.org/3/";
    const read = async (url) => (await fetch(url)).json();
    const series = await read(prefix+"tv/3111?append_to_response=external_ids");
    assert.equal(series.name,"Sky Courier");
    assert.equal(series.first_air_date.slice(0,4),"2024");
    const id = series.external_ids.imdb_id;
    assert.deepEqual((await read(prefix+"find/"+id+"?external_source=imdb_id")).tv_results,[{id:3111}]);
    const season = await read(prefix+"tv/3111/season/1");
    assert.equal(season.id,series.seasons[0].id);
    assert.deepEqual(season.episodes,[{id:31112,season_number:1,episode_number:2}]);
    const stream = "https://torrentio.strem.fun/stream/series/"+id+":1:2.json";
    assert.deepEqual(await read(stream),{streams:[{infoHash:"a".repeat(40),fileIdx:0,behaviorHints:{filename:"Sky Courier 2024 S01E02.webm",videoSize:751}}]});
    for (const url of [stream.replace(":1:2",":1:1"),stream+"?query=1","https://example.invalid/"])
      await assert.rejects(fetch(url), /offline/i);
    await assert.rejects(fetch(stream,{method:"POST"}), /offline/i);
  `);
  assert.equal(result.status, 0, result.stderr);
});

void test("pins the disposable hosted server to the fictional HTTPS origin", () => {
  const result = probe(`
    import assert from "node:assert/strict";
    process.env.PORT = "0";
    PRELOAD;
    assert.equal(process.env.CELBOUND_CINEMA,"1");
    assert.equal(process.env.CELBOUND_CINEMA_ORIGIN,"https://celbound.example");
    await assert.rejects(fetch("https://example.invalid"), /offline/i);
  `);
  assert.equal(result.status, 0, result.stderr);
});

void test("refuses to initialize with a non-disposable database", () => {
  const result = probe("PRELOAD;", false);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /isolated test data/);
});

for (const key of [
  "TMDB_API_TOKEN",
  "REAL_DEBRID_API_TOKEN",
  "CELBOUND_CINEMA",
  "CELBOUND_CINEMA_ORIGIN",
  "NITRO_HOST",
  "DATA_DIR",
]) {
  void test("rejects " + key + " injected after isolation", () => {
    const result = probe(`process.env.${key} = "private"; PRELOAD;`);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /isolated test data/);
  });
}
