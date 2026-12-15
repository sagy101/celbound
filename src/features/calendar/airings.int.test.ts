import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { hashPassphrase } from "../../lib/passphrase";
import { listAirings } from "./airings";

const dir = mkdtempSync(join(tmpdir(), "tracktv-calendar-"));
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  getDatabase().$client.exec(`
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<3)
    INSERT INTO show
    SELECT n,'Series '||n,'Original '||n,'Overview',NULL,NULL,'Ended',NULL,'[]','[]',
       CASE n WHEN 2 THEN 'paused' WHEN 3 THEN 'dropped' END,
       '2020-01-01','2020-01-01','2020-01-01' FROM ids;
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date,active)
    VALUES (1,1,0,1,'Special','2026-12-28',1),
           (2,1,1,1,'Debut','2027-01-01',1),
           (3,2,2,1,'Paused','2027-02-06',1),
           (4,3,1,1,'Dropped','2027-01-01',1),
           (5,1,2,1,'Withdrawn','2027-01-01',0),
           (6,1,1,2,'Undated',NULL,1),
           (7,1,1,3,'Old','2025-12-30',1),
           (8,1,1,4,'Later','2028-01-01',1);
    INSERT INTO watch_state VALUES (1,1,'2026-12-28','manual'), (2,0,'2027-01-01','manual');
  `);
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it("only sends dated airings from the visible and adjacent months with week boundaries", () => {
  const airings = listAirings("2026-12-31");
  expect(airings).toEqual([
    {
      tmdbId: 1,
      name: "Series 1",
      episodes: [
        {
          tmdbId: 1,
          name: "Special",
          airDate: "2026-12-28",
          seasonNumber: 0,
          episodeNumber: 1,
          watched: true,
        },
        {
          tmdbId: 2,
          name: "Debut",
          airDate: "2027-01-01",
          seasonNumber: 1,
          episodeNumber: 1,
          watched: false,
        },
      ],
    },
    {
      tmdbId: 2,
      name: "Series 2",
      episodes: [
        {
          tmdbId: 3,
          name: "Paused",
          airDate: "2027-02-06",
          seasonNumber: 2,
          episodeNumber: 1,
          watched: false,
        },
      ],
    },
  ]);
  expect(listAirings("2040-12-24")).toEqual([]);
});
