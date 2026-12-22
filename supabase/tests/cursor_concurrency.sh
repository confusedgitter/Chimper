#!/usr/bin/env bash
# Regression: a reader must never see seq N+1 while seq N (same user) is still uncommitted.
# Usage: PGHOST=... PGPORT=... PGUSER=... PGDATABASE=... bash supabase/tests/cursor_concurrency.sh  (migration applied, stub_auth if not Supabase)
set -euo pipefail
Q="psql -X -q -t -A -v ON_ERROR_STOP=1"
U=00000000-0000-0000-0000-000000000001
$Q -c "delete from public.records; delete from public.sync_state; delete from public.record_conflicts"
# Writer A: pushes, then holds its transaction open 2s before commit.
$Q -c "set request.uid='$U'; begin; set local role authenticated; select public.push_record('settings','a','{\"w\":\"A\"}',1,null,null); select pg_sleep(2); commit;" >/dev/null &
A=$!; sleep 0.5
# Writer B (starts later): must block on A's per-user lock instead of committing a higher seq first.
$Q -c "set request.uid='$U'; begin; set local role authenticated; select public.push_record('settings','b','{\"w\":\"B\"}',1,null,null); commit;" >/dev/null &
B=$!; sleep 1
MID=$($Q -c "select coalesce(max(change_seq),0) from public.records")   # at t~1.5s: A still open, B must be blocked
wait $A $B
FINAL=$($Q -c "select string_agg(id||':'||change_seq, ',' order by change_seq) from public.records")
[ "$MID" = "0" ] || { echo "FAIL: reader saw seq $MID while an earlier write was uncommitted"; exit 1; }
[ "$FINAL" = "a:1,b:2" ] || { echo "FAIL: final order $FINAL"; exit 1; }
echo "CURSOR OK ($FINAL)"
