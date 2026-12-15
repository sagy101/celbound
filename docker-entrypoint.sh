#!/bin/sh
# Railway mounts volumes root-owned: fix /data, then run the app as the non-root `node` user.
set -eu
if [ -n "${R2_ENDPOINT:-}${R2_BUCKET:-}${R2_ACCESS_KEY_ID:-}${R2_SECRET_ACCESS_KEY:-}" ]; then
  if [ -z "${R2_ENDPOINT:-}" ] || [ -z "${R2_BUCKET:-}" ] || [ -z "${R2_ACCESS_KEY_ID:-}" ] || [ -z "${R2_SECRET_ACCESS_KEY:-}" ]; then
    echo "R2 backups require R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY together." >&2
    exit 1
  fi
  if [ "$#" -eq 2 ] && [ "$1" = node ] && [ "$2" = .output/server/index.mjs ]; then
    set -- litestream replicate -config /etc/litestream.yml -restore-if-db-not-exists -exec "node /app/.output/server/index.mjs"
  fi
fi
chown node:node /data
exec setpriv --reuid=node --regid=node --init-groups "$@"
