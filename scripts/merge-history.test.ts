import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, linkSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import { openDatabase } from "../src/db/client.ts";

const title = `INSERT INTO show VALUES(1,'Synthetic','Synthetic','','','','Ended','2000-01-01','[]','[]','dropped','t','t','t')`;
const episode = `INSERT INTO episode VALUES(10,1,1,1,'One','2000-01-01',20,NULL,1)`;
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "celbound-transfer-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const path = (kind: string) => join(dir, kind, "tracktv.sqlite");
  const src = openDatabase(join(dir, "source")).$client;
  src.exec(`${title};${episode};
 INSERT INTO episode VALUES(11,1,1,2,'Two','2000-01-02',20,NULL,1);
 INSERT INTO watch_state VALUES(10,1,'t','import'),(11,1,'t','crunchyroll');
 INSERT INTO kv VALUES('history.dropped.1','1')`);
  src.close();
  chmodSync(path("source"), 0o600);
  const db = openDatabase(join(dir, "live")).$client;
  t.after(() => db.close());
  function invoke(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ["scripts/merge-history.ts", "--source", path("source"), "--target", path("live"), ...args],
      { encoding: "utf8", timeout: 15000 },
    );
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, /Synthetic/);
    return result;
  }
  function preview() {
    const r = invoke();
    assert.equal(r.status, 0, r.stderr);
    const digest = /approval ([0-9a-f]{64})/.exec(r.stdout)?.[1];
    assert.ok(digest);
    return digest;
  }
  function apply(approval: string) {
    return invoke("--apply", approval, "--backups", dir);
  }
  const edit = (sql: string) => {
    const source = new Database(path("source"));
    try {
      source.exec(sql);
    } finally {
      source.close();
    }
  };
  return { db, dir, path, invoke, preview, apply, edit };
}

for (const side of ["source", "live"]) {
  void test(`refuses a hard link to the ${side} database before preview or backup`, (t) => {
    const { db, dir, path, invoke, preview } = fixture(t);
    const approval = preview();
    const other = join(dir, "other.sqlite");
    linkSync(path(side), other);
    const writer = side === "source" ? new Database(other) : undefined;
    try {
      if (writer) {
        // This committed change lives in the other name's WAL, invisible beside the source.
        const change = writer.prepare("DELETE FROM watch_state WHERE episode_id=11").run();
        assert.equal(change.changes, 1);
        assert.ok(readdirSync(dir).includes("other.sqlite-wal"));
      }
      const result = invoke();
      assert.equal(result.stdout.includes(approval), false, "reissued the old approval");
      const applying = invoke("--apply", approval, "--backups", join(dir, "missing"));
      for (const refusal of [result, applying]) {
        assert.equal(refusal.status, 1);
        assert.equal(refusal.stdout, "");
        assert.match(refusal.stderr, /hard link/);
      }
      assert.equal(db.prepare("SELECT count(*) FROM show").pluck().get(), 0);
    } finally {
      writer?.close();
      unlinkSync(other);
    }
    assert.equal(preview() === approval, side === "live");
  });
}

void test("verified backup precedes merge, preserving manual data and drop overrides", (t) => {
  const { db, dir, preview, apply } = fixture(t);
  db.exec(`${title};${episode}; UPDATE show SET manual_status='paused';
 INSERT INTO watch_state VALUES(10,0,'new','manual');
 INSERT INTO kv VALUES('private','retained')`);
  const digest = preview();
  assert.equal(db.prepare("SELECT count(*) FROM episode").pluck().get(), 1);
  const result = apply(digest);
  assert.equal(result.status, 0, result.stderr);
  const backup = readdirSync(dir).find((x) => x.startsWith("before-"));
  assert.ok(backup);
  const old = new Database(join(dir, backup, "tracktv.sqlite"), { readonly: true });
  try {
    assert.equal(old.prepare("SELECT count(*) FROM episode").pluck().get(), 1);
  } finally {
    old.close();
  }
  assert.deepEqual(db.prepare("SELECT * FROM watch_state ORDER BY episode_id").raw().all(), [
    [10, 0, "new", "manual"],
    [11, 1, "t", "crunchyroll"],
  ]);
  assert.equal(db.prepare("SELECT manual_status FROM show").pluck().get(), "paused");
  assert.equal(db.prepare("SELECT value FROM kv WHERE key='private'").pluck().get(), "retained");
  db.exec("UPDATE show SET manual_status=NULL");
  const replay = apply(preview());
  assert.equal(replay.status, 0, replay.stderr);
  assert.match(replay.stdout, /applied 0/);
  assert.equal(db.prepare("SELECT manual_status FROM show").pluck().get(), null);
});

void test("stale destination and changed input invalidate approval", (t) => {
  const { db, preview, apply, edit } = fixture(t);
  const old = preview();
  db.exec(title);
  assert.match(apply(old).stderr, /approval mismatch/);
  const fresh = preview();
  edit("UPDATE episode SET name='Other'");
  assert.match(apply(fresh).stderr, /approval mismatch/);
  assert.equal(db.prepare("SELECT count(*) FROM episode").pluck().get(), 0);
});
void test("same coordinate with another ID or reused ID with another coordinate fails closed", (t) => {
  const { db, invoke } = fixture(t);
  db.exec(`${title};${episode}; UPDATE episode SET tmdb_id=99`);
  assert.match(invoke().stderr, /episode identity/);
  db.exec("UPDATE episode SET tmdb_id=10, episode_number=5");
  assert.match(invoke().stderr, /episode identity/);
});
void test("rejects unrelated keys, mismatched schema and missing backup option", (t) => {
  const { invoke, preview, edit } = fixture(t);
  assert.match(invoke("--apply", preview()).stderr, /backups/);
  edit("INSERT INTO kv VALUES('other','1')");
  assert.match(invoke().stderr, /receipts/);
  edit("CREATE TABLE other(id INTEGER)");
  assert.match(invoke().stderr, /schema/);
});

void test("an approved import is single-use even if a show is removed later", (t) => {
  const { db, preview, apply, edit, invoke } = fixture(t);
  const result = apply(preview());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(db.prepare("SELECT count(*) FROM watch_state").pluck().get(), 2);
  assert.equal(db.prepare("SELECT manual_status FROM show").pluck().get(), "dropped");
  db.exec("DELETE FROM show");
  const replay = apply(preview());
  assert.equal(replay.status, 0, replay.stderr);
  assert.match(replay.stdout, /applied 0/);
  assert.equal(db.prepare("SELECT count(*) FROM show").pluck().get(), 0);
  edit("UPDATE watch_state SET changed_at='new'");
  assert.match(invoke().stderr, /different transfer/);
});
void test("unavailable backup directory stops all application writes", (t) => {
  const { db, preview, invoke, dir } = fixture(t);
  const r = invoke("--apply", preview(), "--backups", join(dir, "missing"));
  assert.equal(r.status, 1);
  assert.equal(db.prepare("SELECT count(*) FROM show").pluck().get(), 0);
  assert.equal(db.prepare("SELECT count(*) FROM kv").pluck().get(), 0);
});
void test("unresolved status and ambiguous incoming coordinates stop preview", (t) => {
  const { db, edit, invoke } = fixture(t);
  db.exec(title + "; UPDATE show SET manual_status=NULL");
  assert.match(invoke().stderr, /ambiguous existing status/);
  edit("UPDATE episode SET episode_number=1");
  assert.match(invoke().stderr, /invalid episode coordinates/);
});

void test("a fully overlapping first transfer protects later deletions and refuses a different snapshot", (t) => {
  const { db, invoke, preview, apply, edit } = fixture(t);
  db.exec(`${title};${episode};
    INSERT INTO episode VALUES(11,1,1,2,'Two','2000-01-02',20,NULL,1);
    INSERT INTO watch_state VALUES(10,0,'today','manual'),(11,1,'earlier','manual');
    INSERT INTO kv VALUES('history.dropped.1','1')`);
  const first = invoke();
  const initial = apply(preview());
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal(db.prepare("SELECT watched FROM watch_state WHERE episode_id=10").pluck().get(), 0);
  db.exec("DELETE FROM show");
  const second = invoke();
  const replay = apply(preview());
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(db.prepare("SELECT count(*) FROM show").pluck().get(), 0);
  assert.match(first.stdout, /new rows 0 .*receipt pending/);
  assert.match(second.stdout, /receipt recorded/);
  edit("UPDATE watch_state SET changed_at='different'");
  assert.match(invoke().stderr, /different transfer/);
});
void test("a prior drop receipt for a missing show blocks both dropped and active arrivals", (t) => {
  const { db, invoke, edit } = fixture(t);
  db.exec(title + "; INSERT INTO kv VALUES('history.dropped.1','1'); DELETE FROM show");
  assert.match(invoke().stderr, /prior removal/);
  edit("UPDATE show SET manual_status=NULL; DELETE FROM kv");
  assert.match(invoke().stderr, /prior removal/);
  assert.equal(db.prepare("SELECT count(*) FROM show").pluck().get(), 0);
});
void test("genres and networks must both be arrays of strings", (t) => {
  const { edit, invoke } = fixture(t);
  for (const field of ["genres", "networks"]) {
    for (const bad of ["null", "42", "{}", '["ok",42]', '["ok",null]', "[{}]"]) {
      edit(`UPDATE show SET ${field}='${bad}'`);
      assert.match(invoke().stderr, /invalid show metadata/);
    }
    edit(`UPDATE show SET ${field}='["ok"]'`);
  }
  assert.equal(invoke().status, 0);
});

const replicaSchema =
  "CREATE TABLE _litestream_seq (id INTEGER PRIMARY KEY, seq INTEGER); CREATE TABLE _litestream_lock (id INTEGER)";
void test("the exact Litestream replica schema is valid only on the live side", (t) => {
  const { db, preview, apply, invoke, edit } = fixture(t);
  db.exec(replicaSchema + "; INSERT INTO _litestream_seq VALUES(1,5)");
  assert.equal(apply(preview()).status, 0);
  assert.equal(db.prepare("SELECT seq FROM _litestream_seq").pluck().get(), 5);
  db.exec("ALTER TABLE _litestream_seq ADD COLUMN extra INTEGER");
  assert.match(invoke().stderr, /schema/);
  db.exec("DROP TABLE _litestream_seq; DROP TABLE _litestream_lock");
  edit(replicaSchema);
  assert.match(invoke().stderr, /schema/);
});
void test("rejects nonpositive episode IDs and fractional coordinates", (t) => {
  const { edit, invoke } = fixture(t);
  edit("INSERT INTO episode VALUES(-10,1,1,3,'Other',NULL,NULL,NULL,1)");
  assert.match(invoke().stderr, /invalid episode/);
  edit(
    "DELETE FROM episode WHERE tmdb_id=-10; UPDATE episode SET episode_number=2.5 WHERE tmdb_id=11",
  );
  assert.match(invoke().stderr, /invalid episode/);
  edit("UPDATE episode SET episode_number=2,season_number=1.5 WHERE tmdb_id=11");
  assert.match(invoke().stderr, /invalid episode/);
});
void test("refuses episode coordinates and IDs that cannot round-trip through JavaScript", (t) => {
  const { db, edit, invoke } = fixture(t);
  db.exec(title + ";" + episode + "; UPDATE episode SET season_number=9007199254740993");
  assert.match(invoke().stderr, /unsafe integer/);
  db.exec("DELETE FROM episode; DELETE FROM show");
  edit("UPDATE episode SET episode_number=9007199254740993 WHERE tmdb_id=11");
  assert.match(invoke().stderr, /unsafe integer/);
  edit(
    "UPDATE episode SET episode_number=2 WHERE tmdb_id=11; INSERT INTO episode VALUES(9007199254740993,1,1,3,'Other',NULL,NULL,NULL,1)",
  );
  assert.match(invoke().stderr, /unsafe integer/);
});

const progress = `INSERT INTO playback_progress
  (episode_id, added_at, cut, position, duration, intervals, mode, revision, consumed)
  VALUES(10, 't', 'cut', 20, 100, '[[0,20]]', 'ranges', 1, 0)`;
const session = `INSERT INTO playback_session
  (episode_id, session, owner, expires_at, target, cut, mode, sequence, closed)
  VALUES(10, 'private-session', 'viewer', 100, '{}', 'cut', 'ranges', 1, 0)`;

for (const [name, insert] of [
  ["progress", progress],
  ["session", session],
] as const) {
  void test(`refuses source playback ${name} before preview or backup`, (t) => {
    const { db, dir, preview, apply, edit, invoke } = fixture(t);
    const approval = preview();
    edit(insert);
    for (const result of [invoke(), apply(approval)]) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /unexpected source playback/);
      assert.doesNotMatch(result.stderr, /private-session/);
    }
    assert.equal(
      readdirSync(dir).some((name) => name.startsWith("before-")),
      false,
    );
    assert.equal(db.prepare("SELECT count(*) FROM show").pluck().get(), 0);
  });
}

// Recreate the exact pre-Cinema layout without maintaining a second schema fixture.
const previousSchema = `DROP TABLE playback_progress; DROP TABLE playback_session;
 DELETE FROM __drizzle_migrations WHERE created_at=(SELECT max(created_at) FROM __drizzle_migrations)`;

void test("a pre-Cinema snapshot preserves local sessions and progress in the target and backup", (t) => {
  const { db, dir, preview, apply, edit } = fixture(t);
  edit(previousSchema);
  db.exec(`${title};${episode};${session};${progress}`);
  const result = apply(preview());
  assert.equal(result.status, 0, result.stderr);
  const backup = readdirSync(dir).find((x) => x.startsWith("before-"));
  assert.ok(backup);
  const old = new Database(join(dir, backup, "tracktv.sqlite"), { readonly: true });
  try {
    for (const copy of [db, old]) {
      assert.equal(
        copy.prepare("SELECT session FROM playback_session").pluck().get(),
        "private-session",
      );
      assert.equal(copy.prepare("SELECT position FROM playback_progress").pluck().get(), 20);
    }
  } finally {
    old.close();
  }
});

void test("keeps pre-Cinema targets compatible, including the original replica shape", (t) => {
  const { db, preview, apply, edit, invoke } = fixture(t);
  db.exec(previousSchema);
  preview();
  db.exec(replicaSchema);
  edit(previousSchema);
  const result = apply(preview());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(db.prepare("SELECT count(*) FROM watch_state").pluck().get(), 2);
  edit(replicaSchema);
  assert.match(invoke().stderr, /unsupported schema/);
});

void test("rejects an incomplete Cinema migration on the destination", (t) => {
  const { db, invoke } = fixture(t);
  db.exec("DROP INDEX playback_session_session_unique");
  assert.match(invoke().stderr, /unsupported schema/);
});
void test("rejects an altered Cinema source schema", (t) => {
  const { invoke, edit } = fixture(t);
  edit("ALTER TABLE playback_progress ADD COLUMN extra TEXT");
  assert.match(invoke().stderr, /unsupported schema/);
});

void test("an ordinary table starting with sqlite is not an internal SQLite object", (t) => {
  const { db, invoke, edit } = fixture(t);
  db.exec(previousSchema);
  edit(previousSchema + "; CREATE TABLE sqliteXextra(id INTEGER)");
  const result = invoke();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unsupported schema/);
});
