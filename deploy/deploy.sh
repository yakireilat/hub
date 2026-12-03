#!/usr/bin/env bash
# Runs on core-01 in /mesh/data/hub.
#
#   deploy.sh <image>    Deploy: make a rollback point, put incoming/ files in place, start <image>, wait
#                        for it to be healthy, and roll back by itself if it isn't.
#   deploy.sh --done     The deploy was checked and works: remove the rollback point.
#   deploy.sh --rollback Go back to the rollback point's image, compose.yml and hub.yaml (its hub.db copy
#                        stays until --done, in case the data must go back too).
#
# One rollback point at a time, in rollback/: the image, compose.yml and hub.yaml from before the change,
# plus hub.db as it was (a consistent VACUUM INTO copy). It stays until --done or --rollback.
# The Deploy workflow copies the new compose.yml and hub.yaml to incoming/ and this script to here.
set -euo pipefail
cd "$(dirname "$0")"

up() { HUB_IMAGE=$1 docker compose up -d --wait --wait-timeout 120 --remove-orphans; }

# Email through n8n's "hub-notify" webhook (n8n sends it with its Gmail credential) when .env has
# HUB_NOTIFY_WEBHOOK. Sent from inside hub-web, which shares the mesh network with n8n. Never fails the deploy.
notify() {
  local url token
  url=$(sed -n 's/^HUB_NOTIFY_WEBHOOK=//p' .env 2>/dev/null || true)
  token=$(sed -n 's/^HUB_NOTIFY_TOKEN=//p' .env 2>/dev/null || true)
  [ -n "$url" ] || return 0
  # HOOK, not URL: a variable named URL would shadow the URL class that fetch itself needs.
  docker exec -e HOOK="$url" -e TOKEN="$token" -e TITLE="$1" -e LEVEL="$2" -e MESSAGE="$3" hub-web node -e '
    const { HOOK, TOKEN, TITLE, LEVEL, MESSAGE } = process.env;
    fetch(HOOK, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-token": TOKEN },
      body: JSON.stringify({ title: TITLE, level: LEVEL, message: MESSAGE, source: "deploy" }),
      signal: AbortSignal.timeout(10000),
    }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
  ' || echo "notify: could not reach $url" >&2
}

# Puts the rollback point's files back and starts its image. hub.db stays as it is (migrations only add,
# so the older image runs on it); rollback/hub.db is there if the data itself must go back.
restore() {
  cp rollback/compose.yml compose.yml
  [ -f rollback/hub.yaml ] && cp rollback/hub.yaml data/hub.yaml
  up "$(cat rollback/image)" && cat rollback/image > .image
}

case "${1:-}" in
  --done)
    rm -rf rollback incoming
    echo "rollback point removed; $(cat .image) stays"
    exit 0
    ;;
  --rollback)
    [ -s rollback/image ] || { echo "no rollback point" >&2; exit 1; }
    restore
    rm -rf incoming rollback/image rollback/compose.yml rollback/hub.yaml
    echo "rolled back to $(cat .image). rollback/hub.db is the data from before the change, if that must go back too;"
    echo "bash deploy.sh --done removes it."
    exit 0
    ;;
  ""|-*)
    echo "usage: deploy.sh <image> | --done | --rollback" >&2
    exit 2
    ;;
esac

new=$1
prev=$(cat .image 2>/dev/null || true)
mkdir -p data

# A rollback point that was never confirmed: this deploy replaces it, as the running state is now the baseline.
rm -rf rollback && mkdir rollback
echo "$prev" > rollback/image
cp compose.yml rollback/compose.yml
[ -f data/hub.yaml ] && cp data/hub.yaml rollback/hub.yaml
docker exec -e SNAP=/data/rollback.db hub-web node -e \
  'new (require("node:sqlite").DatabaseSync)("/data/hub.db").prepare("VACUUM INTO ?").run(process.env.SNAP)' 2>/dev/null \
  && mv data/rollback.db rollback/hub.db \
  || echo "rollback point: no copy of hub.db (hub-web not running)" >&2

# The new files from the workflow.
[ -f incoming/compose.yml ] && mv incoming/compose.yml compose.yml
[ -f incoming/hub.yaml ] && mv incoming/hub.yaml data/hub.yaml
rmdir incoming 2>/dev/null || true

if up "$new"; then
  echo "$new" > .image
  echo "deployed $new; check it, then: bash deploy.sh --done (or --rollback)"
  notify "Hub deployed" "info" "${new##*:} is live on core-01. Rollback point kept until it's confirmed."
  exit 0
fi

# Name the container that failed instead of assuming hub-web.
echo "the hub stack did not become healthy on $new:" >&2
HUB_IMAGE=$new docker compose ps --all --format '{{.Name}}: {{.State}} {{.Health}}' >&2 || true
HUB_IMAGE=$new docker compose logs --tail 50 >&2 || true
if [ -n "$prev" ]; then
  restore && echo "rolled back to $prev (rollback point kept)" >&2
fi
notify "Hub deploy failed" "error" "${new##*:} did not become healthy; rolled back to ${prev##*:}."
exit 1
