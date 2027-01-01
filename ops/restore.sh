#!/usr/bin/env bash
# Restores a backup into an EMPTY database:  RESTORE_URL=postgres://… BACKUP_PASSPHRASE_FILE=… ops/restore.sh FILE
# It refuses a database that has tables, so it can never write over a live one.
set -Eeuo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

file=${1:?Give the backup file}
: "${RESTORE_URL:?Set RESTORE_URL to an empty database}" "${BACKUP_PASSPHRASE_FILE:?Set BACKUP_PASSPHRASE_FILE}"
for t in node gpg pg_restore psql; do need "$t"; done
[ -s "$file" ] || die "No such backup: $file"
use_database "$RESTORE_URL"

n=$(psql -qXAt -v ON_ERROR_STOP=1 -c "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')" | tr -d '\r')
[ "$n" = 0 ] || die "That database has $n tables. Restore into an empty one."
start=$(date +%s)
unseal "$file" | pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$PGDATABASE"
psql -qX -v ON_ERROR_STOP=1 -c 'analyze'
echo "Restored in $(($(date +%s) - start)) seconds"
psql -qX -c "select (select count(*) from orgs) workspaces, (select count(*) from users) users, (select count(*) from records) records, (select max(updated_at) from records) newest_change"
