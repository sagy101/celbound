import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { hashPassphrase } from "../../lib/passphrase";
import { nextAiring } from "./spotlight";

const directory = mkdtempSync(join(tmpdir(), "celbound-spotlight-"));
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", directory);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test-only login"));
  getDatabase().$client.exec(`
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<6)
    INSERT INTO show
    SELECT n,'Series '||n,'Original '||n,'Plot',NULL,NULL,'Returning Series',NULL,'[]','[]',
       CASE n WHEN 2 THEN 'paused' WHEN 3 THEN 'dropped' END,
       '2026-01-01','2026-01-01','2026-01-01' FROM ids;
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date,active)
    SELECT tmdb_id,tmdb_id,CASE WHEN tmdb_id=4 THEN 0 ELSE 1 END,1,'Past','2026-12-10',tmdb_id<>5 FROM show;
    INSERT INTO watch_state SELECT tmdb_id,tmdb_id<>6,'2026-12-10','import' FROM show;
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    SELECT tmdb_id+10,tmdb_id,1,2,'Plot twist',CASE WHEN tmdb_id=1 THEN '2026-12-31' ELSE '2027-01-01' END FROM show;
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date,active)
    VALUES (21,1,0,2,'Special','2027-01-01',1),
           (22,1,1,3,'Removed','2027-01-01',0),
           (23,1,1,4,'Already seen','2027-01-01',1),
           (24,1,2,2,'Spoiler','2027-01-02',1),
           (25,1,2,1,'Spoiler','2027-01-02',1);
    INSERT INTO watch_state VALUES (23,1,'2026-12-31','manual'), (25,0,'2026-12-31','manual');
  `);
});

afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

it("announces the earliest future regular episode of an active watched series without spoilers", () => {
  getDatabase().$client.pragma("query_only = ON");
  expect(nextAiring("2026-12-31")).toEqual({
    title: "Series 1",
    season: 2,
    episode: 1,
    date: "2027-01-02",
  });
  expect(nextAiring("2027-01-02")).toBeNull();
});
