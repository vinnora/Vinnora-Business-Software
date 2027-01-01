#!/usr/bin/env bash
# Proves that a backup can be restored: backs up DATABASE_URL, restores it into the empty RESTORE_URL and
# compares every row of every table. CI runs it on each change. Don't point DATABASE_URL at the live database
# while people work: rows they change in between would count as differences.
set -Eeuo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
: "${DATABASE_URL:?}" "${RESTORE_URL:?}" "${BACKUP_PASSPHRASE_FILE:?}" "${BACKUP_DIR:?}"

fingerprint() {
  (
    use_database "$1"
    psql -qXAt -v ON_ERROR_STOP=1 -c "select format('select %L, count(*), md5(coalesce(string_agg(md5(t::text), '''' order by md5(t::text)), '''')) from %I.%I t;', schemaname || '.' || tablename, schemaname, tablename) from pg_tables where schemaname in ('public', 'drizzle') and tablename <> 'service_state' order by 1" | tr -d '\r' | psql -qXAt -v ON_ERROR_STOP=1 | tr -d '\r'
  )
}

BACKUP_LOCAL_ONLY=1 bash "$here/backup.sh"
bash "$here/restore.sh" "$(ls -1 "$BACKUP_DIR"/daily/vinnora-*.dump.gpg | tail -n 1)"
before=$(fingerprint "$DATABASE_URL")
after=$(fingerprint "$RESTORE_URL")
[ -n "$before" ] || die "Nothing to compare"
[ "$before" = "$after" ] || { diff <(echo "$before") <(echo "$after") || true; die "The restored database is different"; }
echo "The restored database is the same: $(echo "$before" | wc -l) tables compared"
