# Shared by the scripts here. Needs bash, node, gpg and the Postgres client tools (same major version as the server, or newer).

die() { echo "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null || die "$1 is not installed"; }

# The address in $1 as the PG… variables the Postgres tools read, so the password is never on a command line.
use_database() {
  local out
  out=$(DB="$1" node -e '
    const u = new URL(process.env.DB);
    if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error("not a Postgres address");
    const d = decodeURIComponent;
    console.log([u.hostname, u.port || 5432, d(u.username), d(u.password), d(u.pathname.slice(1)), u.searchParams.get("sslmode") || "prefer", "."].join("\n"));' 2>/dev/null) || die "The database address is not valid"
  { read -r PGHOST; read -r PGPORT; read -r PGUSER; read -r PGPASSWORD; read -r PGDATABASE; read -r PGSSLMODE; } <<<"${out//$'\r'/}"
  export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE
}

seal() { gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 --compress-algo none -o "$1"; }
unseal() { gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" --decrypt "$1"; }
