#!/usr/bin/env bash
# Nightly PostgreSQL + documents backup for the single-VM demo deployment. Keeps 7 days.
# Backups stay on the same VM disk: copy them elsewhere to survive loss of the VM.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${BACKUP_DIR:-/opt/propertysphere/backups}"
mkdir -p "$OUT"; umask 077
dc() { docker compose -f docker-compose.yml -f docker-compose.azure.yml --env-file .env.prod "$@"; }
ts="$(date -u +%Y%m%dT%H%M%SZ)"
dc exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' </dev/null > "$OUT/db-$ts.dump.part"
mv "$OUT/db-$ts.dump.part" "$OUT/db-$ts.dump"
dc exec -T api tar -C /data -czf - storage </dev/null > "$OUT/storage-$ts.tar.gz"
find "$OUT" -type f -mtime +7 -delete
echo "$(date -u +%FT%TZ) backup ok: db-$ts.dump ($(stat -c %s "$OUT/db-$ts.dump") bytes), storage-$ts.tar.gz"
