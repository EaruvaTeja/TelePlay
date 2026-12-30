#!/usr/bin/env bash
# Neon backup. pg_dump needs the DIRECT (non-pooler) endpoint and a client >= server major.
# The Neon endpoint must be reachable from this VPS (IPv6-only: verify at T15 preflight).
set -euo pipefail
umask 077
OUT="${1:-/var/backups/hearth}"
TS="$(date -u +%Y%m%d_%H%M%S)"
mkdir -p "$OUT"
if [ -z "${DATABASE_URL:-}" ]; then
  [ -f /etc/hearth/hearth.env ] || { echo "ERROR: DATABASE_URL unset, no env file"; exit 1; }
  set -a; . /etc/hearth/hearth.env; set +a
fi
# Keep the password out of process arguments. The file is private to this dump.
PASSFILE="$(mktemp)"
trap 'rm -f -- "$PASSFILE"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
PG_URL="$(python3 - "$PASSFILE" 3<<<"$DATABASE_URL" <<'PY'
import re
import sys
from urllib.parse import unquote_to_bytes

# Discard the shell here-string's final newline and the app's query options.
with open(3, "rb") as source:
    url = source.read()[:-1].split(b"?", 1)[0]
scheme, _, rest = url.partition(b"://")
authority, slash, database = rest.partition(b"/")
if scheme not in (b"postgresql+asyncpg", b"postgresql", b"postgres") or authority.count(b"@") > 1:
    sys.exit("ERROR: invalid PostgreSQL DATABASE_URL")

userinfo, at, host = authority.rpartition(b"@")
user, _, encoded_password = userinfo.partition(b":")
if encoded_password:
    password = unquote_to_bytes(encoded_password)
    if re.search(rb"%(?![0-9a-fA-F]{2})", encoded_password) or any(c in password for c in (b"\0", b"\n", b"\r")):
        sys.exit("ERROR: DATABASE_URL password cannot be used in a PostgreSQL password file")
    escaped = password.replace(b"\\", b"\\\\").replace(b":", b"\\:")
    with open(sys.argv[1], "wb") as passfile:
        passfile.write(b"*:*:*:*:" + escaped + b"\n")

# Switch only the host to the direct endpoint; leave encoded user/database intact.
host = host.replace(b"-pooler.", b".", 1)
sys.stdout.buffer.write(b"postgresql://" + user + at + host + slash + database)
PY
)"
unset DATABASE_URL
if [ -s "$PASSFILE" ]; then
  # Preserve the URI password's precedence over inherited libpq defaults.
  unset PGPASSWORD PGSERVICE
  export PGPASSFILE="$PASSFILE"
fi
export PGSSLMODE=require
FILE="$OUT/hearth_${TS}.sql.gz"
echo "Dumping Neon -> $FILE"
pg_dump "$PG_URL" --format=plain --no-owner --no-privileges | gzip > "$FILE"
gzip -t "$FILE"
gunzip -c "$FILE" | tail -n 5 | grep -q "PostgreSQL database dump complete" \
  || { echo "ERROR: incomplete dump"; exit 1; }
echo "OK: $FILE ($(du -h "$FILE" | cut -f1))"
echo "Restore: gunzip -c FILE | psql 'DIRECT postgresql:// URL'"
