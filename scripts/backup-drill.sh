#!/usr/bin/env bash
# Run against a built Celbound image using only disposable volumes and loopback.
set -euo pipefail
image=${1:?Supply a built Celbound Docker image}
root=$(cd "$(dirname "$0")/.." && pwd)
scratch=$(mktemp -d)
app=""
replica=""
cleanup() {
  if [[ -n "$app" ]]; then
    if [[ "$1" != 0 ]]; then docker logs "$app" >&2; fi
    docker rm -fv "$app" >/dev/null
  fi
  if [[ -n "$replica" ]]; then docker volume rm "$replica" >/dev/null; fi
  rm -rf "$scratch"
}
trap 'cleanup "$?"' EXIT

# A restrictive checkout can leave the root-owned template unreadable after COPY.
docker run --rm --pull=never --network none --user node --entrypoint sh "$image" -ec '
  test -r /etc/litestream.yml || { echo "Runtime cannot read the Litestream configuration" >&2; exit 1; }
'
fixture=(-e R2_BUCKET=fixture -e R2_ENDPOINT=http://127.0.0.1 -e R2_ACCESS_KEY_ID=fixture-key -e R2_SECRET_ACCESS_KEY=fixture-secret)
for missing in R2_ENDPOINT R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
  if docker run --rm --pull=never --network none "${fixture[@]}" -e "$missing=" "$image" true >"$scratch/partial.log" 2>&1; then
    echo "A partial R2 configuration started without $missing" >&2
    exit 1
  fi
  grep -q "$missing" "$scratch/partial.log"
done
docker run --rm --pull=never --network none "${fixture[@]}" \
  --mount "type=bind,src=$root/scripts/r2-config-drill.ts,dst=/tmp/r2-config-drill.ts,readonly" \
  "$image" node /tmp/r2-config-drill.ts

node "$root/scripts/test-auth-config.ts" --write-env "$scratch/auth.env"
replica=$(docker volume create)
mount=(--mount "type=volume,src=$replica,dst=/replica")
docker run --rm --pull=never --network none "${mount[@]}" --entrypoint chown "$image" node:node /replica
cat > "$scratch/file.yml" <<'CFG'
dbs:
  - path: /data/tracktv.sqlite
    replica:
      type: file
      path: /replica/tracktv
      sync-interval: 100ms
CFG
chmod 644 "$scratch/file.yml"
helper=/app/.output/server/backup-fixture.ts
config=(--mount "type=bind,src=$scratch/file.yml,dst=/etc/litestream.yml,readonly"
        --mount "type=bind,src=$root/scripts/backup-fixture.ts,dst=$helper,readonly")
start_app() {
  app=$(docker run -d --pull=never --network none --env-file "$scratch/auth.env" "${fixture[@]}" \
    "${config[@]}" "${mount[@]}" --mount type=volume,dst=/data "$image")
  for ((attempt=1; attempt<=40; attempt++)); do
    if docker exec "$app" node -e 'fetch("http://127.0.0.1:3000/health").then(r => process.exitCode = r.ok ? 0 : 1)' 2>/dev/null; then return; fi
    sleep 0.25
  done
  echo "App startup timed out" >&2
  return 1
}
# Keep the writer online. Each revision is checked in a separate
# restore container with a fresh data volume and a read-only replica.
restore() {
  docker run --rm --pull=never --network none "${config[@]}" --mount "type=volume,src=$replica,dst=/replica,readonly" \
    --mount type=volume,dst=/data "$image" sh -ec '
      for i in $(seq 1 30); do
        if litestream restore -force -integrity-check full -config /etc/litestream.yml /data/tracktv.sqlite >/tmp/restore.log 2>&1 &&
            node "$1" "$2" >>/tmp/restore.log 2>&1; then
          cat /tmp/restore.log
          exit 0
        fi
        sleep 1
      done
      cat /tmp/restore.log >&2
      exit 1
    ' sh "$helper" "$1"
}
start_app
docker exec --user node "$app" node "$helper" seed
restore initial
# The prior replica already has the marker. Both restores must see later changes.
docker exec --user node "$app" node "$helper" change
restore latest
docker stop --timeout 20 "$app" >/dev/null
docker rm -v "$app" >/dev/null
app=""
# The default entrypoint must also recover the changes before serving an empty volume.
start_app
docker exec --user node "$app" node "$helper" latest
echo "Manual restore and automatic startup recovered the marker, manual watch, unwatch and dropped series"
