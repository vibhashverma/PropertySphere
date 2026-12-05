#!/usr/bin/env bash
# Restore drill: loads the newest dump into a throw-away database, compares row counts and the capstone
# constraint with the live database, then drops the throw-away database. The live database is only read.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${BACKUP_DIR:-/opt/propertysphere/backups}"
dc() { docker compose -f docker-compose.yml -f docker-compose.azure.yml --env-file .env.prod "$@"; }
pg() { dc exec -T postgres sh -c "$1"; }
dump="$(ls -1t "$OUT"/db-*.dump | head -1)"
scratch="restore_check_$$"
echo "Restoring $(basename "$dump") into $scratch"
pg "createdb -U \"\$POSTGRES_USER\" $scratch" </dev/null
trap 'pg "dropdb -U \"\$POSTGRES_USER\" $scratch" </dev/null' EXIT
pg "pg_restore -U \"\$POSTGRES_USER\" -d $scratch --no-owner --exit-on-error" < "$dump"
q="select format('users=%s properties=%s units=%s listings=%s applications=%s leases=%s payments=%s audit=%s', (select count(*) from users),(select count(*) from properties),(select count(*) from units),(select count(*) from listings),(select count(*) from applications),(select count(*) from leases),(select count(*) from payments),(select count(*) from audit_logs)) || ' overlap_constraint=' || (select count(*) from pg_constraint where conname='leases_no_overlap_active')"
live="$(pg "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Atc \"$q\"" </dev/null)"
restored="$(pg "psql -U \"\$POSTGRES_USER\" -d $scratch -Atc \"$q\"" </dev/null)"
echo "live:     $live"
echo "restored: $restored"
[ "$live" = "$restored" ] && echo "RESTORE CHECK PASSED" || { echo "RESTORE CHECK FAILED"; exit 1; }
