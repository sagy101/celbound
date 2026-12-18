#!/usr/bin/env bash
# First installation only. Existing installations use normal Compose commands.
set -euo pipefail
if [[ "${1:-}" == --help ]]; then
  cat <<'HELP'
Usage: bash scripts/first-install.sh
For a new local Compose project only. Follow docs/compose.md to select the project,
port and CELBOUND_ENV path for a new private instance.env before starting.
Playback is off by default. After installation, see docs/playback.md for the
optional CELBOUND_CINEMA=1 setting. Never put a Real-Debrid token in the file.
HELP
  exit 0
fi

project="${COMPOSE_PROJECT_NAME:-celbound}"
if [[ ! "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
  echo "Choose a valid lowercase COMPOSE_PROJECT_NAME." >&2
  exit 1
fi

check_unused() {
  local containers volumes
  containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
  if [[ -n "$containers" ]]; then
    echo "Existing project $project. See docs/compose.md before continuing." >&2
    exit 1
  fi
  # Docker retains the named volume after compose down.
  volumes=$(docker volume ls -q --filter "name=^${project}_data$")
  if [[ -n "$volumes" ]]; then
    echo "Existing volume ${project}_data. See docs/compose.md before continuing." >&2
    exit 1
  fi
}

: "${CELBOUND_ENV:?Set an absolute private instance.env path}"
compose=(docker compose -p "$project" -f compose.yaml --env-file /dev/null)
check_unused
if [[ "$CELBOUND_ENV" != /* || -e "$CELBOUND_ENV" || -L "$CELBOUND_ENV" ]]; then
  echo "Choose a new absolute path for CELBOUND_ENV." >&2
  exit 1
fi
# Build first, without credentials. Repeat the check after a potentially long build.
CELBOUND_ENV=/dev/null "${compose[@]}" build celbound
check_unused
node scripts/auth-setup.ts --instance "$CELBOUND_ENV"
check_unused
"${compose[@]}" up --no-build --pull never --detach --wait celbound
