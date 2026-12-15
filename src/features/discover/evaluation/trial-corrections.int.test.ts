import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { getDatabase } from "../../../db/client";
import { changeEpisode } from "../../show/tracking";
import {
  clock,
  day,
  expose,
  id,
  library,
  pick,
  read,
  start,
} from "../measurement/measurement-fixture";
import { assign, syntheticCalendar } from "./trial-assignment";
import { observationDigest, rehearse, type ObservationWindow } from "./trial-rehearsal";

// One exposed series, three regular taps. This witness exists only
// inside the disposable fixture. Observe before each insert, under the writer lock.
function observe() {
  const sql = getDatabase().$client;
  sql.exec(`
    CREATE TABLE taps(seq INTEGER PRIMARY KEY, episode, revision, prior, corrected DEFAULT 0);
    CREATE TRIGGER tap BEFORE INSERT ON watch_state WHEN new.watched = 1 BEGIN
      INSERT INTO taps(episode, revision, prior)
      SELECT new.episode_id, new.changed_at, count(*) FROM watch_state WHERE watched = 1;
    END;
    CREATE TRIGGER correction AFTER DELETE ON watch_state WHEN old.watched = 1 BEGIN
      UPDATE taps SET corrected = 1 WHERE episode = old.episode_id AND revision = old.changed_at;
    END;
  `);
  return sql.prepare<[], { episode: number; revision: string; prior: number; corrected: number }>(
    "SELECT * FROM taps ORDER BY seq",
  );
}

function observedView() {
  const calendar = syntheticCalendar();
  calendar.editions = calendar.editions.filter((e) => e.eligible).slice(0, 2);
  const schedule = assign(calendar);
  const coverage = new Map<string, ObservationWindow>();
  const trial = rehearse(calendar, schedule, start - 1, coverage);
  const editions = schedule.pairs.flat().map((slot) => ({
    ...slot,
    served: slot.assigned,
    fallback: null,
    views: [
      {
        ...pick,
        at: slot.publishedAt,
        priorWatches: 0,
        kind: "action",
        foreground: true,
        lead: true,
        position: 1,
      },
    ],
  }));
  const first = editions[0];
  if (!first) throw Error("Missing first exposure");
  for (const edition of editions) trial.record(edition.publishedAt, edition);
  return { trial, coverage, firstEdition: first, schedule };
}

it.each(["before both", "during start", "during continuation"])(
  "checks the original prior count when another writer corrects E1 %s",
  (timing) => {
    const { trial, coverage, firstEdition, schedule } = observedView();
    expose();
    clock(3);
    library(4);
    const sql = getDatabase().$client;
    const taps = observe();
    const peer = new Database(sql.name);
    try {
      // The second writer's E1 insert and reversal leave no surviving row.
      const begin = (boundary: number) => {
        clock(boundary, -1000);
        peer
          .prepare(
            "INSERT INTO watch_state(episode_id, watched, changed_at, source) VALUES(1, 1, ?, 'manual')",
          )
          .run(new Date().toISOString());
      };
      const correct = () => peer.exec("DELETE FROM watch_state WHERE episode_id=1");
      if (timing !== "during continuation") begin(14);
      if (timing === "before both") correct();
      clock(14);
      changeEpisode(2, true);
      if (timing === "during start") correct();
      if (timing === "during continuation") begin(30);
      clock(30);
      changeEpisode(3, true);
      if (timing === "during continuation") correct();

      const all = taps.all();
      expect(all.filter((row) => row.corrected)).toMatchObject([{ episode: 1 }]);
      const rows = all.filter((row) => !row.corrected);
      expect(rows.map((r) => r.episode)).toEqual([2, 3]);
      expect(rows.map((r) => r.prior)).toEqual([
        timing === "during start" ? 1 : 0,
        timing === "during continuation" ? 2 : 1,
      ]);
      function retained(index: number) {
        const row = rows[index];
        if (row?.prior !== index) return null;
        return {
          at: Date.parse(row.revision),
          seasonNumber: 1,
          episodeNumber: row.episode,
          priorWatches: row.prior,
          source: "manual",
          action: "episode",
          undone: false,
        };
      }
      const now = start + 30 * day;
      const first = retained(0);
      const observed = {
        tmdbId: id,
        followedThrough: now,
        start: first,
        continuation: first && retained(1),
        addedAt: start + 3 * day,
        dismissedAt: null,
        earlyDropAt: null,
      };
      // Preserve the verified first tap while the recorder lacks day 30.
      // Only the separate SQLite witness captured the gap and its corrections.
      const fortnight = { ...observed, followedThrough: start + 14 * day, continuation: null };
      coverage.set(observationDigest(schedule.calendarHash, firstEdition, fortnight), {
        from: start,
        through: fortnight.followedThrough,
      });
      expect(trial.follow(fortnight.followedThrough, fortnight)).toBe(true);
      const paused = trial.pause(now - 60_000);
      trial.resume(now, paused);
      expect(trial.follow(now, { ...observed, start: null, continuation: null })).toBe(false);
      const hits = timing === "during start" ? 0 : 1;
      expect(trial.progress(now)).toMatchObject({
        starts14: { hits, eligible: 1 },
        continuation30: { pending: hits, eligible: 0 },
      });
      coverage.set(observationDigest(schedule.calendarHash, firstEdition, observed), {
        from: start,
        through: now,
      });
      expect(trial.follow(now, observed)).toBe(true);
      // The retained diagnostic cannot distinguish these three histories.
      expect(read(30).total).toMatchObject({ starts14: { hits: 1 }, continuation30: { hits: 1 } });
      expect(trial.progress(now)).toMatchObject({
        titles: 1,
        starts14: { hits, eligible: 1 },
        continuation30: { eligible: hits, hits: timing === "before both" ? 1 : 0 },
      });
    } finally {
      peer.close();
      sql.exec("DROP TRIGGER tap; DROP TRIGGER correction; DROP TABLE taps");
    }
  },
);
