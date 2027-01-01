#!/usr/bin/env bash
# Backs up the whole database, attachments included: dump, encrypt, read back, copy off this server.
# Run it daily; docs/operations.md says how. Settings (environment):
#   DATABASE_URL             the database
#   BACKUP_PASSPHRASE_FILE   file with the passphrase; keep a copy of it somewhere else
#   BACKUP_REMOTE            rclone destination outside this server, e.g. offsite:vinnora-backups
#   BACKUP_DIR               local copies (default /var/backups/vinnora)
# Keeps 30 daily and 12 monthly copies in both places. BACKUP_LOCAL_ONLY=1 skips the off-server copy (tests only).
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")"
. ./lib.sh

: "${DATABASE_URL:?Set DATABASE_URL}" "${BACKUP_PASSPHRASE_FILE:?Set BACKUP_PASSPHRASE_FILE}"
[ -s "$BACKUP_PASSPHRASE_FILE" ] || die "The passphrase file is missing or empty"
[ -n "${BACKUP_REMOTE:-}" ] || [ "${BACKUP_LOCAL_ONLY:-}" = 1 ] || die "Set BACKUP_REMOTE: a backup on the same server is lost with it"
DIR=${BACKUP_DIR:-/var/backups/vinnora}
DAILY=30
MONTHLY=12
for t in node gpg pg_dump pg_restore psql; do need "$t"; done
[ -z "${BACKUP_REMOTE:-}" ] || need rclone
use_database "$DATABASE_URL"

step="starting"
tmp=""
# The app reads this row: a failed or missing backup shows under Service Status and sends an alert.
note() {
  psql -qX -v ON_ERROR_STOP=1 -v err="$1" <<'SQL' || echo "Could not record the result in the database" >&2
insert into service_state (name, ok_at, failed_at, error)
values ('backup', case when :'err' = '' then now() end, case when :'err' <> '' then now() end, nullif(:'err', ''))
on conflict (name) do update set ok_at = coalesce(excluded.ok_at, service_state.ok_at), failed_at = coalesce(excluded.failed_at, service_state.failed_at), error = excluded.error;
SQL
}
finish() {
  local code=$?
  [ -z "$tmp" ] || rm -f "$tmp"
  [ "$code" = 0 ] || { echo "Backup FAILED while $step" >&2; note "Failed while $step"; }
}
trap finish EXIT

mkdir -p "$DIR/daily" "$DIR/monthly"
name="vinnora-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
tmp="$DIR/daily/.$name.part"

step="dumping the database"
pg_dump --format=custom --no-owner --no-privileges | seal "$tmp"

# All of it, to the last byte: a copy that was cut short or damaged fails here.
step="reading the copy back"
tables=$(unseal "$tmp" | pg_restore --file=- | grep -c '^COPY ')
[ "$tables" -gt 0 ] || die "The copy holds no tables"

step="comparing its size with the last one"
size=$(wc -c <"$tmp")
last=$(ls -1 "$DIR/daily"/vinnora-*.dump.gpg 2>/dev/null | tail -n 1 || true)
mv "$tmp" "$DIR/daily/$name"
tmp=""
small=0
if [ -n "$last" ] && [ "$size" -lt $(($(wc -c <"$last") / 2)) ]; then small=1; fi

month="$DIR/monthly/vinnora-$(date -u +%Y%m).dump.gpg"
[ -e "$month" ] || cp "$DIR/daily/$name" "$month"

if [ -n "${BACKUP_REMOTE:-}" ]; then
  step="copying it off this server"
  rclone copyto "$DIR/daily/$name" "$BACKUP_REMOTE/daily/$name"
  rclone copy "$month" "$BACKUP_REMOTE/monthly"
fi

# A copy that shrank by half may mean lost data: keep every old one until someone has looked.
if [ "$small" = 1 ]; then step="checking its size: less than half of the last backup. Old copies were kept"; exit 1; fi

step="removing old copies"
ls -1 "$DIR/daily"/vinnora-*.dump.gpg | head -n "-$DAILY" | while read -r f; do rm -f "$f"; done
ls -1 "$DIR/monthly"/vinnora-*.dump.gpg | head -n "-$MONTHLY" | while read -r f; do rm -f "$f"; done
if [ -n "${BACKUP_REMOTE:-}" ]; then
  rclone delete --min-age "${DAILY}d" "$BACKUP_REMOTE/daily"
  rclone delete --min-age 400d "$BACKUP_REMOTE/monthly"
fi

note ""
echo "Backed up $tables tables, $size bytes: $DIR/daily/$name"
