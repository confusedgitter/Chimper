-- Run: psql -v ON_ERROR_STOP=1 -f supabase/tests/sync.sql <scratch db with stub_auth.sql + migration applied>
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
set role authenticated; set request.uid = :'u1';

do $$ declare r jsonb; s1 bigint; s2 bigint; begin
  -- new, matching base, idempotent retry, simultaneous (stale base) newer/older
  r := public.push_record('settings','a','{"v":1}',100,null,null,'A'); assert r->>'status'='ok' and (r->'row'->>'rev')::int=1, 'new'; s1 := (r->'row'->>'change_seq')::bigint;
  r := public.push_record('settings','a','{"v":2}',200,null,1,'A');    assert r->>'status'='ok' and (r->'row'->>'rev')::int=2, 'match'; s1 := (r->'row'->>'change_seq')::bigint;
  r := public.push_record('settings','a','{"v":2}',200,null,1,'A');    assert r->>'status'='ok' and (r->'row'->>'rev')::int=2, 'duplicate retry must not bump rev'; assert (r->'row'->>'change_seq')::bigint = s1, 'duplicate retry returns the same seq';
  r := public.push_record('settings','a','{"v":3}',300,null,1,'B');    assert r->>'status'='won' and (r->'row'->>'rev')::int=3, 'stale-but-newer wins'; s2 := (r->'row'->>'change_seq')::bigint; assert s2 > s1, 'seq strictly increases per accepted write';
  r := public.push_record('settings','a','{"v":4}',250,null,1,'C');    assert r->>'status'='lost' and r->'row'->'data'->>'v'='3' and (r->'row'->>'change_seq')::bigint = s2, 'stale-and-older loses; row (and its seq) unchanged';
  assert (select count(*) from public.record_conflicts) = 2, 'both losers preserved';
  -- delete conflicts: tombstone vs edit, both directions
  perform public.push_record('settings','d','{"v":1}',100,null,null,'A');
  r := public.push_record('settings','d','{"v":1}',400,400,1,'B');     assert r->>'status'='ok', 'delete ok';
  r := public.push_record('settings','d','{"v":9}',500,null,1,'A');    assert r->>'status'='won' and r->'row'->>'deleted_at' is null, 'newer edit beats stale delete';
  r := public.push_record('settings','d','{"v":9}',600,600,2,'B');     assert r->>'status'='won' or r->>'status'='ok', 'newer delete accepted';
  r := public.push_record('settings','d','{"v":7}',550,null,1,'A');    assert r->>'status'='lost' and r->'row'->>'deleted_at'='600', 'older edit loses to newer delete';
  assert (select count(*) from (select distinct user_id, change_seq from public.records) d)=(select count(*) from public.records), '(user_id, change_seq) unique';
  -- validation
  begin perform public.push_record('Bad Name','x','{}',1,null,null); raise exception 'bad table accepted'; exception when sqlstate '22023' then null; end;
  begin perform public.push_record('settings','x','[]',1,null,null);  raise exception 'array data accepted'; exception when sqlstate '22023' then null; end;
end $$;

-- direct DML bypassing push_record() is denied (no grants, no write policies)
do $$ begin
  begin insert into public.records(user_id,table_name,id,data,client_updated_at,rev,change_seq) values (auth.uid(),'settings','z','{}',1,1,99); raise exception 'direct insert allowed'; exception when insufficient_privilege then null; end;
  begin update public.records set data='{}'; raise exception 'direct update allowed'; exception when insufficient_privilege then null; end;
  begin delete from public.records; raise exception 'direct delete allowed'; exception when insufficient_privilege then null; end;
  begin insert into public.record_conflicts(user_id,table_name,id,data,client_updated_at) values (auth.uid(),'s','z','{}',1); raise exception 'conflict insert allowed'; exception when insufficient_privilege then null; end;
  begin delete from public.record_conflicts; raise exception 'conflict delete allowed'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.sync_state; raise exception 'sync_state readable'; exception when insufficient_privilege then null; end;
end $$;

-- isolation between users
set request.uid = :'u2';
do $$ begin
  assert (select count(*) from public.records)=0 and (select count(*) from public.record_conflicts)=0, 'u2 sees u1 data';
  perform public.push_record('settings','a','{"mine":true}',1,null,null,'X');
  assert (select count(*) from public.records)=1, 'u2 has own row only';
  assert (select data->>'v' from public.records where id='a') is null, 'no cross-user bleed';
end $$;
set request.uid = :'u1';
do $$ begin assert (select data->>'v' from public.records where id='a')='3', 'u1 row untouched by u2'; end $$;

-- anon has nothing; function search_path is pinned; function not executable by anon
reset role; set role anon;
do $$ begin
  begin perform 1 from public.records; raise exception 'anon select allowed'; exception when insufficient_privilege then null; end;
  begin perform public.push_record('settings','q','{}',1,null,null); raise exception 'anon push allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where proname='push_record'), 'definer + fixed search_path'; end $$;
select 'SQL OK' as result;
