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
PG_URL="$(DATABASE_URL="${DATABASE_URL:-}" python3 - <<'PYURL'
import os
import re
from urllib.parse import unquote

base, _, query = os.environ["DATABASE_URL"].partition("?")
match = re.fullmatch(
    r"postgres(?:ql)?(?:\+asyncpg)?://([^/@]+@)?([a-zA-Z0-9.-]+)(:[0-9]+)?(/.*)?",
    base,
)
if not match:
    raise SystemExit("ERROR: DATABASE_URL must be a PostgreSQL URL with a direct or pooled DNS host")
userinfo, host, port, database = match.groups()
endpoint, dot, domain = host.partition(".")
if dot:
    host = endpoint.removesuffix("-pooler") + dot + domain

# Preserve libpq options and percent encoding. Schema is only used by the app.
options = []
gssmode = os.environ.get("PGGSSENCMODE", "prefer")
query = query.rstrip("&")
for option in query.split("&") if query else []:
    key, _, value = option.partition("=")
    key = unquote(key)
    if key in {"host", "service"}:
        raise SystemExit("ERROR: use the URL hostname and explicit options for Neon backups")
    if key == "gssencmode":
        gssmode = unquote(value)
    if key != "schema":
        options.append(option)
if os.environ.get("PGSERVICE"):
    raise SystemExit("ERROR: use explicit options instead of PGSERVICE for Neon backups")
if gssmode not in {"", "disable", "prefer"}:
    raise SystemExit("ERROR: Neon backups require TLS and cannot use the configured GSS encryption mode")

# libpq uses the last URI value for duplicate options, ahead of environment defaults.
# Disable GSS encryption so libpq always performs the TLS hostname check.
options += ["sslmode=verify-full", "gssencmode=disable"]
print(f"postgresql://{userinfo or ''}{host}{port or ''}{database or '/'}?{'&'.join(options)}")
PYURL
)"
export PGSSLROOTCERT="${PGSSLROOTCERT:-system}"

FILE="$OUT/hearth_${TS}.sql.gz"
TEMP_FILE="$(mktemp "$OUT/.hearth_${TS}.XXXXXX")"
trap 'rm -f -- "$TEMP_FILE"' EXIT
echo "Dumping Neon -> $FILE"
pg_dump "$PG_URL" --format=plain --no-owner --no-privileges | gzip > "$TEMP_FILE"
gzip -t "$TEMP_FILE"
gunzip -c "$TEMP_FILE" | tail -n 5 | grep -q "PostgreSQL database dump complete" \
  || { echo "ERROR: incomplete dump"; exit 1; }
mv -- "$TEMP_FILE" "$FILE"
echo "OK: $FILE ($(du -h "$FILE" | cut -f1))"
echo "Restore: gunzip -c FILE | psql 'DIRECT postgresql:// URL'"
