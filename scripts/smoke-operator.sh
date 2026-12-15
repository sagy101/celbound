#!/usr/bin/env bash
set -euo pipefail
timeout --kill-after=5s 60s docker run --rm --pull=never --network none \
  --mount "type=bind,src=$(dirname "$(realpath "$0")")/smoke-operator.ts,dst=/tmp/smoke-operator.ts,readonly" \
  "${1:?Supply a built Celbound Docker image}" node /tmp/smoke-operator.ts
