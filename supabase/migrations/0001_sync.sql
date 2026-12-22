-- Chimper sync schema (generic per-user record store mirroring Dexie tables).
-- Security model: clients can only SELECT their own rows. ALL writes go through push_record()
-- (SECURITY DEFINER, fixed search_path, explicit auth.uid() checks). Browser uses the anon key only.

-- Per-user change counter. Incrementing it takes a row lock held until commit, so one user's writes are
-- serialised and change_seq order == commit order. A reader can therefore never see seq N+1 committed
-- while seq N is still in flight, so a `change_seq > cursor` pull cannot permanently skip a change.
-- (A global sequence cannot give this: nextval order is not commit order.) The counter can skip values (e.g. duplicate
-- retries and losing writes consume one without changing a row); that is harmless: only monotonic, commit-ordered seq matters.
create table if not exists public.sync_state (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  last_seq bigint not null default 0
);

create table if not exists public.records (
  user_id           uuid   not null references auth.users(id) on delete cascade,
  table_name        text   not null check (table_name ~ '^[a-z][a-z0-9_]{0,63}$'),
  id                text   not null check (char_length(id) between 1 and 128),
  data              jsonb  not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 1048576),
  client_updated_at bigint not null check (client_updated_at >= 0),
  deleted_at        bigint,                    -- soft delete (tombstone)
  rev               bigint not null,           -- bumped on every accepted write
  change_seq        bigint not null,           -- per-user pull cursor (see sync_state)
  device_id         text,
  primary key (user_id, table_name, id)
);
create index if not exists records_user_seq_idx on public.records (user_id, change_seq);

-- Losing versions are kept so no write is silently lost. Written only by push_record().
create table if not exists public.record_conflicts (
  conflict_id bigint generated always as identity primary key,
  user_id     uuid   not null references auth.users(id) on delete cascade,
  table_name  text   not null,
  id          text   not null,
  data        jsonb  not null,
  client_updated_at bigint not null,
  deleted_at  bigint,
  device_id   text,
  lost_at     timestamptz not null default now()
);
create index if not exists record_conflicts_user_idx on public.record_conflicts (user_id, lost_at desc);

alter table public.sync_state       enable row level security;  -- no policies, no grants: definer function only
alter table public.records          enable row level security;
alter table public.record_conflicts enable row level security;

drop policy if exists records_write on public.records;          -- removed: direct writes are not allowed
drop policy if exists conflicts_insert on public.record_conflicts;
drop policy if exists records_select on public.records;
create policy records_select on public.records for select to authenticated using (user_id = auth.uid());
drop policy if exists conflicts_select on public.record_conflicts;
create policy conflicts_select on public.record_conflicts for select to authenticated using (user_id = auth.uid());

-- Minimal grants: read-only for signed-in users, nothing for anon.
revoke all on public.records, public.record_conflicts, public.sync_state from public, anon, authenticated;
grant select on public.records, public.record_conflicts to authenticated;

-- Conflict-safe write. Returns {status, row}:
--   ok    accepted (new row, base rev matched, or an idempotent retry of an already-applied write)
--   won   rev mismatch, this write is newer: accepted, previous server version saved to record_conflicts
--   lost  rev mismatch, server is newer: this write saved to record_conflicts, caller adopts `row`
create or replace function public.push_record(
  p_table text, p_id text, p_data jsonb, p_updated_at bigint, p_deleted_at bigint, p_base_rev bigint, p_device text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  cur public.records;
  res public.records;
  seq bigint;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_table is null or p_table !~ '^[a-z][a-z0-9_]{0,63}$' then raise exception 'invalid table' using errcode = '22023'; end if;
  if p_id is null or char_length(p_id) not between 1 and 128 then raise exception 'invalid id' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) >= 1048576 then raise exception 'invalid data' using errcode = '22023'; end if;
  if p_updated_at is null or p_updated_at < 0 then raise exception 'invalid timestamp' using errcode = '22023'; end if;

  insert into public.sync_state (user_id) values (uid) on conflict do nothing;
  update public.sync_state set last_seq = last_seq + 1 where user_id = uid returning last_seq into seq; -- serialises this user's writes

  select * into cur from public.records where user_id = uid and table_name = p_table and id = p_id for update;

  if not found then
    insert into public.records (user_id, table_name, id, data, client_updated_at, deleted_at, rev, change_seq, device_id)
      values (uid, p_table, p_id, p_data, p_updated_at, p_deleted_at, 1, seq, p_device) returning * into res;
    return jsonb_build_object('status', 'ok', 'row', to_jsonb(res));
  end if;

  -- Duplicate retry (response lost after a successful write): identical content => no new revision.
  if cur.data = p_data and cur.client_updated_at = p_updated_at and cur.deleted_at is not distinct from p_deleted_at then
    return jsonb_build_object('status', 'ok', 'row', to_jsonb(cur));
  end if;

  if cur.rev = p_base_rev then
    update public.records set data = p_data, client_updated_at = p_updated_at, deleted_at = p_deleted_at,
      rev = cur.rev + 1, change_seq = seq, device_id = p_device
      where user_id = uid and table_name = p_table and id = p_id returning * into res;
    return jsonb_build_object('status', 'ok', 'row', to_jsonb(res));
  end if;

  if p_updated_at > cur.client_updated_at then
    insert into public.record_conflicts (user_id, table_name, id, data, client_updated_at, deleted_at, device_id)
      values (uid, p_table, p_id, cur.data, cur.client_updated_at, cur.deleted_at, cur.device_id);
    update public.records set data = p_data, client_updated_at = p_updated_at, deleted_at = p_deleted_at,
      rev = cur.rev + 1, change_seq = seq, device_id = p_device
      where user_id = uid and table_name = p_table and id = p_id returning * into res;
    return jsonb_build_object('status', 'won', 'row', to_jsonb(res));
  end if;

  insert into public.record_conflicts (user_id, table_name, id, data, client_updated_at, deleted_at, device_id)
    values (uid, p_table, p_id, p_data, p_updated_at, p_deleted_at, p_device);
  return jsonb_build_object('status', 'lost', 'row', to_jsonb(cur));
end $$;
revoke all on function public.push_record(text, text, jsonb, bigint, bigint, bigint, text) from public, anon;
grant execute on function public.push_record(text, text, jsonb, bigint, bigint, bigint, text) to authenticated;

-- Realtime: clients only use change events as a "pull now" signal (RLS still applies to what they receive).
do $$ begin
  alter publication supabase_realtime add table public.records;
exception when duplicate_object or undefined_object then null; end $$;
