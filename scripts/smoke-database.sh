#!/usr/bin/env bash
# Open the migrated database through the native binding in the shipped image.
set -euo pipefail
timeout --kill-after=5s 15s docker exec --user node --workdir /app/.output/server "$1" node -e '
  const Database = require("better-sqlite3");
  const db = new Database(require("node:path").join(process.env.DATA_DIR, "tracktv.sqlite"), { fileMustExist: true });
  try {
    db.exec("BEGIN");
    db.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run("ci-volume-write", "ok");
    db.exec("ROLLBACK");
  } finally {
    db.close();
  }
'
