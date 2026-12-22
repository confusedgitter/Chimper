#!/usr/bin/env bash
# Spins up a throwaway local Postgres (needs server binaries + postgres OS user), runs all SQL tests.
set -euo pipefail
B=${PGBIN:-/usr/lib/postgresql/16/bin}; D=$(mktemp -d); chown postgres "$D"; R=$(cd "$(dirname "$0")/.." && pwd)
su postgres -c "$B/initdb -D $D/d -A trust >/dev/null && $B/pg_ctl -D $D/d -o '-p 5544 -k $D' -l $D/log -w start >/dev/null"
trap 'su postgres -c "$B/pg_ctl -D $D/d -m immediate stop >/dev/null"; rm -rf $D' EXIT
export PGHOST=$D PGPORT=5544 PGUSER=postgres
psql -q -c "create database t" postgres; export PGDATABASE=t
psql -q -v ON_ERROR_STOP=1 -f "$R/tests/stub_auth.sql" -f "$R/migrations/0001_sync.sql" 2>&1 | grep -v NOTICE || true
psql -q -v ON_ERROR_STOP=1 -f "$R/migrations/0001_sync.sql" 2>&1 | grep -E 'ERROR' && exit 1   # idempotent re-apply
psql -q -v ON_ERROR_STOP=1 -t -f "$R/tests/sync.sql"
bash "$R/tests/cursor_concurrency.sh"
