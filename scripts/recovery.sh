#!/usr/bin/env bash
# Use from the Compose project root. The app container must already exist and be stopped.
set -euo pipefail
umask 077
fail() { echo "$1" >&2; exit 1; }
action=${1:-}
file=${2:-}
case "$action" in
  backup)
    [[ $# == 2 && "$file" == /* ]] || fail "Use backup /absolute/path/to/new.sqlite"
    [[ ! -e "$file" && ! -L "$file" ]] || fail "Already exists. Choose a new file."
    ;;
  restore)
    [[ $# == 3 && "$file" == /* && -f "$file" && ! -L "$file" && "$3" =~ ^[0-9a-f]{64}$ ]] ||
      fail "Use restore /absolute/path/to/backup.sqlite trusted-sha256"
    ;;
  *) fail "Choose backup or restore. See docs/recovery.md." ;;
esac

standalone() {
  for suffix in -wal -shm -journal; do
    [[ ! -e "$file$suffix" && ! -L "$file$suffix" ]] || fail "Use a standalone backup without SQLite sidecars."
  done
}
standalone

id=$(docker compose ps -aq celbound)
[[ "$id" =~ ^[0-9a-f]+$ ]] || fail "Expected one Celbound container in this project."
volume=$(docker inspect -f '{{range .Mounts}}{{if and (eq .Type "volume") (eq .Destination "/data")}}{{.Name}}{{end}}{{end}}' "$id")
[[ -n "$volume" ]] || fail "Expected a named volume at /data."
image=$(docker inspect -f '{{.Image}}' "$id")
running=$(docker ps -q --filter "volume=$volume")
[[ -z "$running" ]] || fail "Stop Celbound and every other writer on this volume first."

# Use the installed SQLite binding and no service environment. Checkpoint on a private
# working copy only. Rebuild SQLite's transient shared memory index from committed WAL.
check=$(cat <<'NODE'
const fs = require("node:fs");
const {createHash} = require("node:crypto");
const Database = require("better-sqlite3");
const [action, expected] = process.argv.slice(1);
const file = "/data/tracktv.sqlite";
const tmp = "/tmp/check.sqlite";
const restoring = action === "restore";
function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
if (restoring) {
  if (fs.readdirSync("/data").length) throw Error("Target must be empty.");
  const bytes = fs.readFileSync(0);
  if (digest(bytes) !== expected) throw Error("Digest mismatch.");
  fs.writeFileSync(tmp, bytes, {flag: "wx", mode: 0o600});
} else {
  for (const suffix of ["", "-wal", "-journal"]) {
    const stat = fs.lstatSync(file + suffix, {throwIfNoEntry: false});
    if (suffix && !stat) continue;
    if (!stat?.isFile()) throw Error("Missing or unsafe database file.");
    fs.copyFileSync(file + suffix, tmp + suffix);
  }
}
try {
  const db = new Database(tmp, {fileMustExist: true});
  const [{busy}] = db.pragma("wal_checkpoint(TRUNCATE)");
  if (busy || db.pragma("integrity_check", {simple: true}) !== "ok" ||
      db.pragma("foreign_key_check").length) throw Error();
  db.prepare("SELECT episode_id, watched, source, changed_at FROM watch_state LIMIT 1").get();
  db.prepare("SELECT tmdb_id, manual_status FROM show LIMIT 1").get();
  db.close();
} catch (cause) {
  throw Error("Database integrity or Celbound schema check failed.", {cause});
}
if (restoring) {
  fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(file, 0o600);
  if (digest(fs.readFileSync(file)) !== expected) throw Error("Restored file differs. Leave this project stopped.");
} else {
  const bytes = fs.readFileSync(tmp);
  console.error(digest(bytes));
  process.stdout.write(bytes);
}
NODE
)
mount="type=volume,src=$volume,dst=/data"
if [[ "$action" == backup ]]; then mount+=,readonly; fi
run=(docker run --rm --pull=never --log-driver none --network none --read-only --tmpfs /tmp:mode=1777
     --user node --workdir /app/.output/server --entrypoint node --mount "$mount")
if [[ "$action" == backup ]]; then
  temp=$(mktemp "$file.partial.XXXXXXXX")
  trap 'rm -f "$temp"' EXIT
  # Keep the source digest on stderr separate from the database on stdout.
  if ! sent=$("${run[@]}" "$image" -e "$check" backup 2>&1 > "$temp"); then fail "$sent"; fi
  digest=$(sha256sum < "$temp")
  [[ "${digest%% *}" == "$sent" ]] || fail "Transfer mismatch. No backup was published."
  standalone
  ln -T "$temp" "$file"
  echo "$sent"
else
  "${run[@]}" -i "$image" -e "$check" restore "$3" < "$file"
  echo "Restored. Start this project and check known progress before using it."
fi
