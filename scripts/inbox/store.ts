import { closeSync, existsSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const lifetime = 30 * 86_400_000;
const maxBytes = 16 * 1024;
const maxReports = 250;
const schema = `CREATE TABLE inbox_report (
  id TEXT PRIMARY KEY CHECK(length(id)=36),
  json TEXT NOT NULL CHECK(json_valid(json)),
  received INTEGER NOT NULL
) STRICT`;

type SaveResult = "created" | "duplicate" | "conflict" | "full";

export function createStore(path: string, now = Date.now) {
  if (path !== ":memory:" && !existsSync(path)) closeSync(openSync(path, "wx", 0o600));
  const db = new DatabaseSync(path, { timeout: 1000 });
  try {
    // Refuse an accidental tracker or other application database before writing.
    const objects = db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL").all();
    if (objects.length === 0) db.exec(schema);
    else if (objects.length !== 1 || objects[0]?.sql !== schema)
      throw Error("Unexpected inbox database");
    db.exec("PRAGMA secure_delete=ON");
    const expired = db.prepare("DELETE FROM inbox_report WHERE received <= ?");
    function purge(time = now()) {
      expired.run(time - lifetime);
    }
    purge();
    const existing = db.prepare("SELECT json FROM inbox_report WHERE id=?");
    const insert = db.prepare(`INSERT INTO inbox_report(id,json,received)
      SELECT ?,?,? WHERE (SELECT count(*) FROM inbox_report) < ?`);
    const select = db.prepare("SELECT id,json,received FROM inbox_report ORDER BY received,rowid");
    const remove = db.prepare("DELETE FROM inbox_report WHERE id=?");
    return {
      save(id: string, json: string): SaveResult {
        // Serialize retry and capacity checks even when two processes share a volume.
        db.exec("BEGIN IMMEDIATE");
        try {
          const received = now();
          purge(received);
          const previous = existing.get(id);
          let result: SaveResult = "full";
          if (previous) result = previous.json === json ? "duplicate" : "conflict";
          else if (
            Buffer.byteLength(json) <= maxBytes &&
            insert.run(id, json, received, maxReports).changes === 1
          )
            result = "created";
          db.exec("COMMIT");
          return result;
        } finally {
          if (db.isTransaction) db.exec("ROLLBACK");
        }
      },
      list() {
        purge();
        return select.all().map(({ id, json, received }) => {
          if (typeof id !== "string" || typeof json !== "string" || typeof received !== "number")
            throw Error("Invalid inbox record");
          return { id, json, received };
        });
      },
      remove(id: string) {
        purge();
        return remove.run(id).changes === 1;
      },
      purge: () => {
        purge();
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
