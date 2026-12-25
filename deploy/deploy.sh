#!/usr/bin/env bash
# Deploy one image tag on the VPS, with health verification and rollback.
#
#   deploy/deploy.sh <image-tag>
#
# Run from the deployment directory that holds compose.prod.yaml and .env
# (the CD workflow copies both scripts there and invokes this over SSH).
#
# Steps:
#   1. Pull the API and migrate images for <image-tag>.
#   2. Run migrations (one-shot container; Prisma holds an advisory lock).
#   3. Start the new API version.
#   4. Poll /api/v1/health/ready until healthy or timeout.
#   5. On failure, restart the previously deployed tag and exit non-zero.
#
# Migrations are never rolled back automatically. They must be backward
# compatible with the previous release (expand/contract; see
# docs/adr/0007-ci-cd.md), which is what makes restarting the old image safe.
set -Eeuo pipefail

TAG="${1:?usage: deploy.sh <image-tag>}"
COMPOSE=(docker compose -f compose.prod.yaml)
STATE_FILE=".deployed-tag"
HEALTH_URL="http://127.0.0.1:${API_PORT:-3000}/api/v1/health/ready"
HEALTH_TIMEOUT_SECONDS=90

log() { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }

set_tag() {
  # Persist IMAGE_TAG in .env so compose (and cron maintenance) use it.
  if grep -q '^IMAGE_TAG=' .env; then
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" .env
  else
    printf 'IMAGE_TAG=%s\n' "$1" >> .env
  fi
  export IMAGE_TAG="$1"
}

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
  while ((SECONDS < deadline)); do
    if curl --silent --fail --max-time 3 "$HEALTH_URL" > /dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}

PREVIOUS_TAG="$(cat "$STATE_FILE" 2> /dev/null || true)"
log "deploying ${TAG} (previous: ${PREVIOUS_TAG:-none})"

set_tag "$TAG"
"${COMPOSE[@]}" --profile deploy pull api migrate

log 'running migrations'
"${COMPOSE[@]}" --profile deploy run --rm migrate

log 'starting api'
"${COMPOSE[@]}" up -d api

if wait_healthy; then
  printf '%s\n' "$TAG" > "$STATE_FILE"
  log "healthy: ${TAG} is live"
  docker image prune --force --filter 'until=168h' > /dev/null || true
  exit 0
fi

log "health check failed for ${TAG}"
"${COMPOSE[@]}" logs --tail 100 api || true

if [[ -n "$PREVIOUS_TAG" ]]; then
  log "rolling back to ${PREVIOUS_TAG}"
  set_tag "$PREVIOUS_TAG"
  "${COMPOSE[@]}" up -d --no-deps api
  if wait_healthy; then
    log "rollback to ${PREVIOUS_TAG} is healthy"
  else
    log "rollback to ${PREVIOUS_TAG} is ALSO unhealthy; manual intervention required"
  fi
fi
exit 1
