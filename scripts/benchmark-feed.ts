import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDatabase } from "../src/db/client.ts";
import { listLibrary } from "../src/features/show/library.ts";
import { makeFeed } from "../src/features/up-next/feed.ts";
import { previousVisit } from "../src/features/up-next/visit.ts";

const dir = mkdtempSync(join(tmpdir(), "tracktv-benchmark-"));
process.env.DATA_DIR = dir;
const db = getDatabase();
try {
  db.$client.exec(`
 WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<300)
 INSERT INTO show SELECT i,'Series '||i,'Series '||i,'Synopsis',NULL,NULL,'Returning Series','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01' FROM seq;
 WITH RECURSIVE ep(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM ep WHERE i<19999)
 INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
 SELECT i+1,i%300+1,1,i/300+1,'Episode '||i,'2020-01-01' FROM ep;
 INSERT INTO watch_state SELECT tmdb_id,1,'2020-01-01','manual' FROM episode WHERE episode_number<=32;
 `);
  const today = "2026-01-01";
  const timings = Array.from({ length: 22 }, () => {
    const start = performance.now();
    const feed = makeFeed(listLibrary(), today, previousVisit(today));
    if (feed.queue.length !== 300 || !JSON.stringify(feed).length) throw Error("Unexpected feed");
    return performance.now() - start;
  })
    .slice(2)
    .sort((a, b) => a - b);
  const p95 = timings[18];
  if (p95 === undefined) throw Error("Missing measurements");
  console.log("300 shows, 20000 episodes, 20 samples, p95", p95.toFixed(1), "ms");
  if (p95 >= 200) process.exitCode = 1;
} finally {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
}
