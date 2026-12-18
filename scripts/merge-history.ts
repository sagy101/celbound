// Standalone Node 24 operator. Install alongside the application's better-sqlite3.
// Only the independently reconciled, single-file rehearsal is accepted as input.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";

// Pin both the pre-Cinema layout and the complete 0003 migration.
const schemaHash = "a2bd332bad2aa5ebe971a167ff42a822e53e93f60878f390aa399d1e823ccabe";
const cinemaSchemaHash = "522f42e1084d4feb263a79ba1fc416c10bc17f78e68b279a9a0f5b6082d8e612";
// Same migrations plus the exact _litestream_seq and _litestream_lock tables in the pinned runtime.
const replicatedSchemaHash = "cd430e1b75309d4cf823ba0168bf4a382f47943c85cf18af92686f5d67e13d97";
const replicatedCinemaSchemaHash =
  "6aa09cd93952423104f18f7d3858b4d3b66d76b3fc922df3ad4c87b9e4062c3c";
const receipt = "history.celbound.v1";
type DB = Database.Database;
class Refusal extends Error {}
function check(ok: boolean, message: string) {
  if (!ok) throw new Refusal(message);
}
function valid(db: DB, schema: "main" | "incoming") {
  const rows = db
    .prepare(
      `SELECT type,name,sql FROM ${schema}.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name`,
    )
    .raw()
    .all();
  const actual = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  check(
    actual === schemaHash ||
      actual === cinemaSchemaHash ||
      (schema === "main" &&
        (actual === replicatedSchemaHash || actual === replicatedCinemaSchemaHash)),
    "unsupported schema",
  );
  check(
    db.pragma(schema + ".integrity_check", { simple: true }) === "ok" &&
      !db.prepare("PRAGMA " + schema + ".foreign_key_check").get(),
    "integrity failed",
  );
  rejectRows(
    db,
    `SELECT 1 FROM ${schema}.show WHERE tmdb_id NOT BETWEEN 1 AND 9007199254740991
    UNION ALL SELECT 1 FROM ${schema}.episode
    WHERE tmdb_id NOT BETWEEN -9007199254740991 AND 9007199254740991
    OR season_number NOT BETWEEN -9007199254740991 AND 9007199254740991
    OR episode_number NOT BETWEEN -9007199254740991 AND 9007199254740991`,
    "unsafe integer",
  );
  return actual;
}
function rejectRows(db: DB, sql: string, message: string) {
  check(!db.prepare(sql).get(), message);
}
function validateInput(db: DB) {
  if (valid(db, "incoming") === cinemaSchemaHash)
    rejectRows(
      db,
      "SELECT 1 FROM incoming.playback_progress UNION ALL SELECT 1 FROM incoming.playback_session",
      "unexpected source playback",
    );
  check(Boolean(db.prepare("SELECT 1 FROM incoming.show").get()), "empty source");
  rejectRows(
    db,
    "SELECT 1 FROM incoming.show WHERE tmdb_id<=0 OR NOT json_valid(genres) OR NOT json_valid(networks)",
    "invalid show metadata",
  );
  rejectRows(
    db,
    `SELECT 1 FROM incoming.show i
     WHERE json_type(i.genres)!='array' OR json_type(i.networks)!='array'
        OR EXISTS (SELECT 1 FROM json_each(i.genres) WHERE type!='text')
        OR EXISTS (SELECT 1 FROM json_each(i.networks) WHERE type!='text')`,
    "invalid show metadata",
  );
  rejectRows(
    db,
    `SELECT 1 FROM incoming.kv k WHERE value!='1' OR NOT EXISTS (
 SELECT 1 FROM incoming.show s WHERE s.manual_status='dropped' AND k.key='history.dropped.'||s.tmdb_id)
 UNION ALL SELECT 1 FROM incoming.show s WHERE manual_status IS NOT NULL AND
 (manual_status!='dropped' OR NOT EXISTS (SELECT 1 FROM incoming.kv WHERE key='history.dropped.'||s.tmdb_id))`,
    "invalid drop receipts",
  );
  rejectRows(
    db,
    "SELECT 1 FROM incoming.watch_state WHERE watched!=1 OR source NOT IN ('crunchyroll','import')",
    "unexpected source decision",
  );
  rejectRows(
    db,
    `SELECT 1 FROM incoming.episode WHERE active!=1 OR tmdb_id<=0
 OR typeof(season_number)!='integer' OR season_number<0
 OR typeof(episode_number)!='integer' OR episode_number<=0
 UNION ALL SELECT 1 FROM incoming.episode GROUP BY show_id,season_number,episode_number HAVING count(*)>1`,
    "invalid episode coordinates",
  );
}
function compatible(db: DB) {
  // A previous drop can outlive its show and indicate deliberate removal.
  rejectRows(
    db,
    `SELECT 1 FROM incoming.show i JOIN main.kv k ON k.key='history.dropped.'||i.tmdb_id
     LEFT JOIN main.show t ON i.tmdb_id=t.tmdb_id WHERE t.tmdb_id IS NULL`,
    "possible prior removal",
  );
  rejectRows(
    db,
    `SELECT 1 FROM incoming.show i JOIN main.show t USING(tmdb_id)
 WHERE i.original_name!=t.original_name OR i.first_air_date IS NOT t.first_air_date`,
    "show identity conflict",
  );
  rejectRows(
    db,
    `SELECT 1 FROM incoming.episode i JOIN main.episode t USING(tmdb_id)
 WHERE t.active!=1 OR i.show_id!=t.show_id OR i.season_number!=t.season_number OR i.episode_number!=t.episode_number
 UNION ALL SELECT 1 FROM incoming.episode i JOIN main.episode t USING(show_id,season_number,episode_number)
 WHERE i.tmdb_id!=t.tmdb_id`,
    "episode identity conflict",
  );
  rejectRows(
    db,
    `SELECT 1 FROM incoming.show i JOIN main.show t USING(tmdb_id)
 WHERE i.manual_status='dropped' AND t.manual_status IS NULL AND NOT EXISTS
 (SELECT 1 FROM main.kv WHERE key='history.dropped.'||t.tmdb_id)`,
    "ambiguous existing status",
  );
}
const tables = [
  ["show", "tmdb_id"],
  ["episode", "tmdb_id"],
  ["watch_state", "episode_id"],
  ["kv", "key"],
] as const;
function approval(db: DB, source: string) {
  valid(db, "main");
  const hash = createHash("sha256").update("celbound-v1:" + source);
  for (const [table, key] of tables) {
    const where = table === "kv" ? "WHERE key GLOB 'history.*'" : "";
    const rows = db.prepare(`SELECT * FROM main.${table} ${where} ORDER BY ${key}`).raw().all();
    hash.update(JSON.stringify(rows));
  }
  return hash.digest("hex");
}
function plan(db: DB, source: string) {
  const digest = approval(db, source);
  const prior = db.prepare("SELECT value FROM main.kv WHERE key=?").pluck().get(receipt);
  if (prior !== undefined) {
    check(prior === source, "different transfer already recorded");
    return { digest, changes: 0, pendingReceipt: false };
  }
  compatible(db);
  let changes = 0;
  const additions: Record<string, number> = {};
  for (const [table, key] of tables) {
    const row = db
      .prepare<[], { n: number }>(
        `SELECT count(*) AS n FROM incoming.${table} i LEFT JOIN main.${table} t USING(${key}) WHERE t.${key} IS NULL`,
      )
      .get();
    if (!row) throw new Refusal("missing count");
    additions[table] = row.n;
    changes += row.n;
  }
  return { digest, changes, additions, pendingReceipt: true };
}
function merge(db: DB, source: string, digest: string) {
  const planned = plan(db, source);
  check(planned.digest === digest, "approval mismatch");
  if (!planned.pendingReceipt) return 0;
  let actual = 0;
  for (const [table, key] of tables) {
    actual += db
      .prepare(
        `INSERT INTO main.${table} SELECT i.* FROM incoming.${table} i LEFT JOIN main.${table} t USING(${key}) WHERE t.${key} IS NULL`,
      )
      .run().changes;
  }
  check(actual === planned.changes, "unexpected change count");
  db.prepare("INSERT INTO main.kv(key,value) VALUES(?,?)").run(receipt, source);
  valid(db, "main");
  return actual;
}
async function backup(db: DB, root: string, source: string, digest: string) {
  const dir = mkdtempSync(join(root, "before-"));
  const path = join(dir, "tracktv.sqlite");
  await db.backup(path);
  const copy = new Database(path, { readonly: true, fileMustExist: true });
  try {
    check(approval(copy, source) === digest, "backup approval mismatch");
  } finally {
    copy.close();
  }
  console.log("verified backup", dir);
}
async function main() {
  process.umask(0o077);
  const {
    values: { source, target, apply, backups },
  } = parseArgs({
    options: {
      source: { type: "string" },
      target: { type: "string" },
      apply: { type: "string" },
      backups: { type: "string" },
    },
  });
  if (!source || !target) throw new Refusal("supply --source and --target");
  if (apply !== undefined && (!backups || !/^[a-f0-9]{64}$/.test(apply)))
    throw new Refusal("apply requires preview digest and --backups");
  const file = lstatSync(source),
    dest = lstatSync(target);
  check(
    file.isFile() &&
      dest.isFile() &&
      (file.dev !== dest.dev || file.ino !== dest.ino) &&
      (file.mode & 0o077) === 0,
    "require distinct files and private source",
  );
  // Another name for the same database can have a separate WAL or journal.
  check(file.nlink === 1 && dest.nlink === 1, "source and target must have no other hard links");
  check(
    !["-wal", "-shm", "-journal"].some((s) => existsSync(source + s)),
    "source must be a closed standalone snapshot",
  );
  const data = readFileSync(source);
  const fingerprint = createHash("sha256").update(data).digest("hex");
  const work = mkdtempSync(join(tmpdir(), "celbound-"));
  try {
    const snapshot = join(work, "snapshot.sqlite");
    writeFileSync(snapshot, data, { flag: "wx" });
    const db = new Database(target, { readonly: apply === undefined, fileMustExist: true });
    try {
      db.pragma("foreign_keys=ON");
      db.pragma("trusted_schema=OFF");
      db.prepare("ATTACH DATABASE ? AS incoming").run(snapshot);
      validateInput(db);
      const preview = db.transaction(() => plan(db, fingerprint)).deferred();
      console.log(
        "source",
        fingerprint,
        "new rows",
        preview.changes,
        preview.additions ?? {},
        preview.pendingReceipt ? "receipt pending" : "receipt recorded",
      );
      if (apply === undefined) {
        console.log("approval", preview.digest);
        return;
      }
      check(preview.digest === apply, "approval mismatch");
      if (!backups) throw new Refusal("missing backups");
      await backup(db, backups, fingerprint, apply);
      const count = db.transaction(() => merge(db, fingerprint, apply)).immediate();
      console.log(
        "applied",
        count,
        preview.pendingReceipt ? "receipt created" : "receipt unchanged",
      );
    } finally {
      db.close();
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
try {
  await main();
} catch (error) {
  console.error(
    error instanceof Refusal
      ? error.message
      : "Merge aborted. Check options, database and backup access.",
  );
  process.exitCode = 1;
}
