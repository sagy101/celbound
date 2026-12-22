#!/usr/bin/env bash
# Local CI: verifies one commit in a clean, throwaway worktree, using pinned local tools
# (frozen install, full gate, coverage, build, and /health smoke with and without Docker).
# With --post, it records the result on GitHub as a "local-ci" commit status,
# so PRs show a real check without Actions.
#
# Usage: scripts/local-ci.sh [--post] [<commit>]   (default commit: HEAD)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/ci-env.sh"

post=false
if [[ "${1:-}" == "--post" ]]; then post=true; shift; fi
sha="$(git rev-parse --verify "${1:-HEAD}^{commit}")"
short="${sha:0:7}"
repo_root="$(git rev-parse --show-toplevel)"
mise_bin="${MISE_BIN:-$HOME/.local/bin/mise}"
work="$(mktemp -d "${TMPDIR:-/tmp}/tracktv-local-ci-${short}-XXXX")"
server_pid=""

stop_server() {
  [[ -n "$server_pid" ]] || return 0
  if kill "$server_pid" 2>/dev/null; then
    for _ in {1..20}; do
      kill -0 "$server_pid" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL "$server_pid" 2>/dev/null || true
  fi
  wait "$server_pid" 2>/dev/null || true
  server_pid=""
  cat "$host_log" >>"$log"
}

cleanup() {
  stop_server
  git -C "$repo_root" worktree remove --force "$work" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

post_status() { # state description
  [[ "$post" == true ]] || return 0
  gh api --silent "repos/{owner}/{repo}/statuses/$sha" \
    -f state="$1" -f context="local-ci" -f description="$2" >/dev/null
}

if [[ "$post" == true ]] && ! gh api --silent "repos/{owner}/{repo}/commits/$sha" 2>/dev/null; then
  echo "local-ci: $short is not on GitHub yet; push it before using --post" >&2
  exit 2
fi

# Reserve the retained log privately without changing the worktree's umask.
log="$(mktemp "$work-XXXXXX.log")"
echo "local-ci: verifying $short in $work (log: $log)"
post_status pending "running local checks"

run() { # step-name command...
  local name="$1"; shift
  echo "==> $name" | tee -a "$log"
  if ! (cd "$work" && "$@") >>"$log" 2>&1; then
    echo "local-ci: FAILED at '$name' (see $log)" >&2
    post_status failure "failed at: $name"
    exit 1
  fi
}

git -C "$repo_root" worktree add --detach --quiet "$work" "$sha"
run "mise trust" "$mise_bin" trust --quiet
run "mise install" "$mise_bin" install --quiet
x() { "$mise_bin" exec -- "$@"; }
# Match a normal checkout without altering the shared git hooks.
LEFTHOOK=0 run "pnpm install" x pnpm install --frozen-lockfile
run "Playwright Chromium" x pnpm exec playwright install --only-shell chromium
run "pnpm check" x pnpm check
run "Storybook visual tests" x pnpm storybook:test
run "pnpm test:coverage" x pnpm test:coverage
run "pnpm build" x pnpm build
run "pnpm build:inbox" x pnpm build:inbox
run "Standalone inbox smoke" timeout --kill-after=5s 45s "$mise_bin" exec -- node scripts/inbox/smoke.ts

run "pnpm test:startup" x pnpm test:startup
run "Login browser tests" x pnpm test:e2e
run "Ephemeral smoke credentials" x node scripts/test-auth-config.ts --write-env "$work/.env.auth-smoke"

# Let the OS reserve a loopback port. Only this child's listening line can identify it.
host_log="$(mktemp "$work/host-XXXXXX")"
echo "==> /health smoke" | tee -a "$log"
node_bin="$(cd "$work" && "$mise_bin" which node)"
# Node gives inherited variables precedence over --env-file.
(
  cd "$work"
  exec env -i DATA_DIR="$work/data" NITRO_HOST=127.0.0.1 PORT=0 APP_VERSION="$sha" \
    "$node_bin" --env-file="$work/.env.auth-smoke" .output/server/index.mjs >>"$host_log" 2>&1
) &
server_pid=$!
# Startup and retries share the original 20-second window. Each transfer is bounded.
deadline=$((SECONDS + 20))
port=""
for _ in {1..40}; do
  if (( SECONDS >= deadline )) || ! kill -0 "$server_pid" 2>/dev/null; then break; fi
  port=$(sed -nE 's|^➜ Listening on: http://127\.0\.0\.1:([1-9][0-9]{0,4})/$|\1|p' "$host_log")
  [[ -z "$port" ]] || break
  sleep 0.5
done

body=""
if [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )); then
  for _ in {1..40}; do
    if (( SECONDS >= deadline )) || ! kill -0 "$server_pid" 2>/dev/null; then break; fi
    body="$(curl --disable --noproxy '*' -fsS --max-time 3 --write-out ' %{http_code}' \
      "http://127.0.0.1:$port/health" 2>/dev/null)" && break
    body="" # curl can print the expected JSON before timing out.
    sleep 0.5
  done
fi
expected="{\"status\":\"ok\",\"version\":\"$sha\"} 200"
if ! kill -0 "$server_pid" 2>/dev/null; then body="server exited"; fi
if [[ "$body" != "$expected" ]]; then
  echo "local-ci: FAILED /health smoke: got '$body', expected '$expected'" >&2
  post_status failure "failed at: /health smoke"
  exit 1
fi
stop_server

image="tracktv:local-ci-$sha"

docker_build() {
  git archive "$sha" |
    timeout --kill-after=5s 600s docker build --build-arg "APP_VERSION=$sha" -t "$image" -
}

cleanup_container() {
  local status="$1"
  if (( status != 0 )); then
    timeout --kill-after=5s 10s docker logs "$container" || true
  fi
  if ! timeout --kill-after=5s 20s docker rm --force --volumes "$container"; then
    exit 1
  fi
  exit "$status"
}

docker_smoke() (
  trap 'exit 130' INT
  trap 'exit 143' TERM

  local container address body
  container="$(timeout --kill-after=5s 30s docker run --detach \
    --env-file "$work/.env.auth-smoke" --env PORT=8080 --publish 127.0.0.1::8080 --mount type=volume,dst=/data "$image")" || return
  trap 'cleanup_container "$?"' EXIT
  address="$(timeout --kill-after=5s 10s docker port "$container" 8080/tcp)" || return
  if [[ ! "$address" =~ ^127\.0\.0\.1:[0-9]+$ ]]; then
    echo "Docker did not publish the expected loopback address: $address" >&2
    return 1
  fi
  body="$(timeout --kill-after=5s 35s curl --disable --noproxy '*' -fsS --max-time 3 \
    --retry 30 --retry-delay 1 --retry-all-errors "http://$address/health")" || return
  printf '%s\n' "$body"
  "$work/scripts/smoke-database.sh" "$container" || return
  jq -se --arg version "$sha" 'length == 1 and .[0].status == "ok" and .[0].version == $version' <<< "$body"
)

run "Private output exclusions" x scripts/check-private-outputs.sh
run "Docker build" docker_build
run "Docker /health smoke" docker_smoke
run "Compose persistence and installer checks" timeout --kill-after=20s 180 "$mise_bin" exec -- bash scripts/compose-smoke.sh "$image"
run "Offline private comparison CLI" "$work/scripts/smoke-operator.sh" "$image"
run "Offline backup restore" timeout --kill-after=5s 120 "$mise_bin" exec -- "$work/scripts/backup-drill.sh" "$image"

echo "local-ci: PASS $short"
post_status success "gate, coverage, build, host and Docker /health passed"
