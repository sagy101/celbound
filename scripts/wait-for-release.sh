#!/usr/bin/env bash
set -euo pipefail
url=${1:?Supply the public health URL}
tag=${2:?Supply the expected release tag}
attempts=${3:-60}
delay=${4:-5}
for ((i=1; i<=attempts; i++)); do
  if curl -qfsS --connect-timeout 3 --max-time 5 "$url" |
    jq -se --arg tag "$tag" 'length == 1 and .[0].status == "ok" and .[0].version == $tag' >/dev/null; then
    echo "Healthy release $tag"
    exit 0
  fi
  if ((i < attempts)); then sleep "$delay"; fi
done
echo "Health endpoint did not report release $tag after $attempts attempts" >&2
exit 1
