// Only mounted by the offline drill, next to the shipped SQLite binding.
import assert from "node:assert/strict";
import Database from "better-sqlite3";

const action = process.argv[2];
const readonly = action !== "seed" && action !== "change";
if (!readonly) assert.equal(process.env.R2_BUCKET, "fixture");
const db = new Database("/data/tracktv.sqlite", {
  fileMustExist: true,
  readonly,
});
const initial = "2025-01-01T00:00:00.000Z";
const watched = "2025-01-02T00:00:00.000Z";
const cleared = "2025-01-03T00:00:00.000Z";
const dropped = "2025-01-04T00:00:00.000Z";

function check(latest: boolean) {
  const value = db.prepare("SELECT value FROM kv WHERE key = ?").pluck();
  assert.equal(value.get("backup-drill"), "synthetic marker");
  assert.deepEqual(
    db
      .prepare(
        `SELECT e.tmdb_id, e.episode_number, w.watched, w.source, w.changed_at
                FROM episode e JOIN watch_state w ON w.episode_id = e.tmdb_id
                WHERE e.show_id = 7 AND e.active = 1 ORDER BY e.episode_number`,
      )
      .raw()
      .all(),
    latest
      ? [
          [71, 1, 1, "manual", watched],
          [72, 2, 0, "manual", cleared],
        ]
      : [
          [71, 1, 0, "import", initial],
          [72, 2, 1, "import", initial],
        ],
  );
  assert.deepEqual(
    db
      .prepare("SELECT name, manual_status, last_activity_at FROM show WHERE tmdb_id = 7")
      .raw()
      .get(),
    ["Paper Moon Express", latest ? "dropped" : null, latest ? dropped : initial],
  );
  if (latest) {
    assert.equal(value.get("watch.single/" + watched), "1");
    assert.equal(value.get("watch.drop/7"), dropped);
  }
}

try {
  if (action === "seed") {
    db.transaction(() => {
      assert.equal(db.prepare("SELECT COUNT(*) FROM show").pluck().get(), 0);
      db.exec(`
        INSERT INTO kv(key, value) VALUES ('backup-drill', 'synthetic marker');
        INSERT INTO show(tmdb_id, name, original_name, overview, tmdb_status, genres, networks,
                         added_at, last_activity_at, refreshed_at)
          VALUES (7, 'Paper Moon Express', 'Paper Moon Express', '', 'Ended', '[]', '[]',
                  '${initial}', '${initial}', '${initial}');
        INSERT INTO episode(tmdb_id, show_id, season_number, episode_number, name, air_date)
          VALUES (71, 7, 1, 1, 'Ticket', '2024-12-01'), (72, 7, 1, 2, 'Departure', '2024-12-08');
        INSERT INTO watch_state(episode_id, watched, changed_at, source)
          VALUES (71, 0, '${initial}', 'import'), (72, 1, '${initial}', 'import');
      `);
    }).immediate();
  } else if (action === "change") {
    db.transaction(() => {
      check(false);
      db.exec(`
        UPDATE watch_state SET watched = 1, source = 'manual', changed_at = '${watched}' WHERE episode_id = 71;
        UPDATE watch_state SET watched = 0, source = 'manual', changed_at = '${cleared}' WHERE episode_id = 72;
        UPDATE show SET manual_status = 'dropped', last_activity_at = '${dropped}' WHERE tmdb_id = 7;
        INSERT INTO kv(key, value) VALUES ('watch.single/${watched}', '1'), ('watch.drop/7', '${dropped}');
      `);
    }).immediate();
  } else if (action === "initial" || action === "latest") {
    check(action === "latest");
    console.log("Recovered", action, "episode and series state");
  } else throw new Error("Unexpected backup drill action");
} finally {
  db.close();
}
