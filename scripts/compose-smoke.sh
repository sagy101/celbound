#!/usr/bin/env bash
# Docker integration check. Run from the release root with the image to test.
set -euo pipefail
image="${1:?Provide a local Celbound image}"
private="$(mktemp -d)"
project="celbound-check-$(node -p 'crypto.randomBytes(8).toString("hex")')"
export CELBOUND_PORT="" CELBOUND_ENV="$private/instance.env"
compose() { docker compose -p "$project" -f compose.yaml --env-file /dev/null "$@"; }
cleanup() {
  node -e 'require("node:fs").rmSync(process.argv[1], {recursive: true})' "$private"
}
trap cleanup EXIT
node scripts/auth-setup.ts --instance "$CELBOUND_ENV" >/dev/null
docker tag "$image" "$project-celbound:latest"
trap 'compose down --volumes >/dev/null; docker image rm "$project-celbound:latest" >/dev/null; cleanup' EXIT
# A shell belonging to another installation must not supply credentials or enable providers.
export APP_PASSPHRASE_HASH=invalid SESSION_SECRET=invalid TMDB_API_TOKEN=sentinel
export R2_BUCKET=sentinel CELBOUND_CINEMA=1 REAL_DEBRID_API_TOKEN=sentinel
compose config --quiet
compose create --no-build --pull never
container="$(compose ps --all --quiet celbound)"
test "$(docker inspect --format '{{(index (index .HostConfig.PortBindings "3000/tcp") 0).HostIp}}' "$container")" = 127.0.0.1
compose up --detach --no-build --pull never --wait --wait-timeout 60
ORIGIN="http://$(compose port celbound 3000)" node --input-type=module - "$private"/owner-*.txt <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const base = process.env.ORIGIN;
const body = new URLSearchParams({ passphrase: readFileSync(process.argv[2], "utf8").trim() });
const login = (origin) => fetch(base + "/login", { method: "POST", headers: { origin }, body, redirect: "manual" });
assert.equal((await login("https://elsewhere.test")).status, 403);
const response = await login(base);
assert.equal(response.status, 303);
const cookie = response.headers.get("set-cookie");
assert.ok(cookie?.includes("HttpOnly") && cookie.includes("Secure"));
NODE
compose exec -T --user node celbound node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
assert.ok(!process.env.TMDB_API_TOKEN && !process.env.R2_BUCKET && !process.env.CELBOUND_CINEMA);
assert.ok(!("REAL_DEBRID_API_TOKEN" in process.env));
assert.equal(process.env.DATA_DIR, "/data");
writeFileSync("/data/probe", "survived");
NODE
# Only an explicit setting in the private file can enable playback setup.
cp -p "$CELBOUND_ENV" "$private/default.env"
printf '%s\n' CELBOUND_CINEMA=1 REAL_DEBRID_API_TOKEN=fixture-instance >>"$CELBOUND_ENV"
compose up --detach --force-recreate --no-build --pull never --wait --wait-timeout 60
compose exec -T --user node celbound node -e 'require("node:assert/strict").equal(require("node:fs").readFileSync("/data/probe", "utf8"), "survived")'

compose exec -T --user node celbound node --input-type=module <<'NODE'
import assert from "node:assert/strict";
assert.equal(process.env.CELBOUND_CINEMA, "1");
assert.ok(process.env.REAL_DEBRID_API_TOKEN === "fixture-instance");
NODE
mv "$private/default.env" "$CELBOUND_ENV"

# A first install must refuse an existing project even after its containers are removed.
refuse_install() {
  local kind="$1"
  # Keep the generated env file so a broken guard still cannot issue a build.
  if COMPOSE_PROJECT_NAME="$project" \
      bash scripts/first-install.sh >"$private/result" 2>&1; then
    echo "First install accepted an occupied $kind." >&2
    exit 1
  fi
  grep -Fq "Existing $kind" "$private/result"
}
compose stop celbound
refuse_install project
compose down
test -z "$(compose ps -aq)"
refuse_install volume
test -z "$(compose ps -aq)"
compose up --detach --no-build --pull never --wait --wait-timeout 60
compose exec -T --user node celbound node -e 'require("node:assert/strict").equal(require("node:fs").readFileSync("/data/probe", "utf8"), "survived")'
compose exec -T --user node celbound node -e 'require("node:assert/strict").ok(!process.env.CELBOUND_CINEMA && !("REAL_DEBRID_API_TOKEN" in process.env))'
