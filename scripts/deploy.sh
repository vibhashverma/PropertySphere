#!/usr/bin/env bash
# Deploys a tagged set of images to a single Docker host over SSH, verifies health, and rolls back on failure.
# Called by .github/workflows/delivery.yml. Secrets (.env.prod) live ONLY on the server; nothing sensitive is copied.
#
# Required env: DEPLOY_HOST DEPLOY_USER DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS DEPLOY_DOMAIN IMAGE_TAG IMAGE_PREFIX
# Optional:     DEPLOY_DIR (default /opt/propertysphere)
#
# Rollback caveat: database migrations are forward-only. Rolling images back is safe only because migrations follow
# expand/contract (see docs/git-governance.md): the previous version must still work against the migrated schema.
set -euo pipefail

: "${DEPLOY_HOST:?}" "${DEPLOY_USER:?}" "${DEPLOY_SSH_KEY:?}" "${DEPLOY_KNOWN_HOSTS:?}" "${DEPLOY_DOMAIN:?}" "${IMAGE_TAG:?}" "${IMAGE_PREFIX:?}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/propertysphere}"
REGISTRY="$(printf '%s' "$IMAGE_PREFIX" | tr '[:upper:]' '[:lower:]')"   # GHCR paths must be lowercase

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
umask 077
printf '%s\n' "$DEPLOY_SSH_KEY" > "$work/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$work/known_hosts"
ssh_opts=(-i "$work/key" -o UserKnownHostsFile="$work/known_hosts" -o StrictHostKeyChecking=yes -o BatchMode=yes)
target="$DEPLOY_USER@$DEPLOY_HOST"

echo "==> Uploading compose files"
# shellcheck disable=SC2029  # DEPLOY_DIR is deliberately expanded on the client
ssh "${ssh_opts[@]}" "$target" "mkdir -p '$DEPLOY_DIR/docker'"
scp "${ssh_opts[@]}" docker-compose.yml docker-compose.prod.yml "$target:$DEPLOY_DIR/"
scp "${ssh_opts[@]}" docker/Caddyfile "$target:$DEPLOY_DIR/docker/"

echo "==> Deploying $IMAGE_TAG to $DEPLOY_HOST"
# shellcheck disable=SC2087  # expanding locally is intended for the variables we pass in
ssh "${ssh_opts[@]}" "$target" bash -s <<REMOTE
set -euo pipefail
cd '$DEPLOY_DIR'
[ -f .env.prod ] || { echo ".env.prod missing on server (create it from .env.docker.example)"; exit 2; }
export REGISTRY='$REGISTRY' DOMAIN='$DEPLOY_DOMAIN'
dc() { docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod "\$@"; }
prev="\$(cat .last_good_tag 2>/dev/null || true)"

healthy() {
  # public HTTPS path + private API readiness + worker readiness
  curl -fsS --max-time 10 "https://$DEPLOY_DOMAIN/login" -o /dev/null &&
  dc exec -T api wget -q -O /dev/null http://127.0.0.1:4000/ready &&
  dc exec -T worker wget -q -O /dev/null http://127.0.0.1:4300/ready
}

IMAGE_TAG='$IMAGE_TAG' dc pull
if IMAGE_TAG='$IMAGE_TAG' dc up -d --remove-orphans --wait --wait-timeout 180 && sleep 5 && IMAGE_TAG='$IMAGE_TAG' healthy; then
  echo '$IMAGE_TAG' > .last_good_tag
  echo "Deployed $IMAGE_TAG"
else
  echo "Deployment of $IMAGE_TAG FAILED health checks" >&2
  if [ -n "\$prev" ]; then
    echo "Rolling back to \$prev" >&2
    IMAGE_TAG="\$prev" dc up -d --remove-orphans --wait --wait-timeout 180 || true
  fi
  exit 1
fi
REMOTE
echo "==> Done"
