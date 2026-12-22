-- Chimper sync schema. Generic per-user record store mirroring Dexie tables.
-- Apply in the Supabase SQL editor (or `supabase db push`). Anon key + RLS only; no service role in the client.

create sequence if not exists public.records_change_seq;

create table if not exists public.records (
  user_id           uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  table_name        text   not null check (char_length(table_name) between 1 and 64),
  id                text   not null check (char_length(id) between 1 and 128),
  data              jsonb  not null default '{}'::jsonb,
  client_updated_at bigint not null,          -- ms epoch from the writing device (used for last-write-wins)
  deleted_at        bigint,                   -- soft delete
  rev               bigint not null default 1,-- bumped on every accepted write; clients send the rev they last saw
  change_seq        bigint not null default nextval('public.records_change_seq'), -- pull cursor
  device_id         text,
  primary key (user_id, table_name, id)
);
create index if not exists records_user_seq_idx on public.records (user_id, change_seq);

-- Losing versions are kept so no write is silently lost.
create table if not exists public.record_conflicts (
  conflict_id bigint generated always as identity primary key,
  user_id     uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  table_name  text   not null,
  id          text   not null,
  data        jsonb  not null,
  client_updated_at bigint not null,
  deleted_at  bigint,
  device_id   text,
  lost_at     timestamptz not null default now()
);
create index if not exists record_conflicts_user_idx on public.record_conflicts (user_id, lost_at desc);

alter table public.records enable row level security;
alter table public.record_conflicts enable row level security;

-- Clients may read their own rows. All writes go through push_record() (security invoker + RLS).
drop policy if exists records_select on public.records;
create policy records_select on public.records for select to authenticated using (user_id = auth.uid());
drop policy if exists records_write on public.records;
create policy records_write on public.records for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists conflicts_select on public.record_conflicts;
create policy conflicts_select on public.record_conflicts for select to authenticated using (user_id = auth.uid());
drop policy if exists conflicts_insert on public.record_conflicts;
create policy conflicts_insert on public.record_conflicts for insert to authenticated with check (user_id = auth.uid());

revoke all on public.records, public.record_conflicts from anon;
grant select, insert, update on public.records to authenticated;
grant select, insert on public.record_conflicts to authenticated;
grant usage on sequence public.records_change_seq to authenticated;

-- Conflict-safe write. Returns {status, row}:
--   ok        accepted (new row, or p_base_rev matched the server rev)
--   won       rev mismatch but this write is newer: accepted, previous server version saved to record_conflicts
--   lost      rev mismatch and server is newer: write saved to record_conflicts, caller must adopt `row`
create or replace function public.push_record(
  p_table text, p_id text, p_data jsonb, p_updated_at bigint, p_deleted_at bigint, p_base_rev bigint, p_device text default null
) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cur public.records;
  res public.records;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;

  select * into cur from public.records where user_id = uid and table_name = p_table and id = p_id for update;

  if not found then
    insert into public.records (user_id, table_name, id, data, client_updated_at, deleted_at, device_id)
    values (uid, p_table, p_id, p_data, p_updated_at, p_deleted_at, p_device) returning * into res;
    return jsonb_build_object('status', 'ok', 'row', to_jsonb(res));
  end if;

  if cur.rev = coalesce(p_base_rev, -1) or (cur.data = p_data and cur.deleted_at is not distinct from p_deleted_at) then
    update public.records set data = p_data, client_updated_at = p_updated_at, deleted_at = p_deleted_at,
      rev = cur.rev + 1, change_seq = nextval('public.records_change_seq'), device_id = p_device
      where user_id = uid and table_name = p_table and id = p_id returning * into res;
    return jsonb_build_object('status', 'ok', 'row', to_jsonb(res));
  end if;

  if p_updated_at > cur.client_updated_at then
    insert into public.record_conflicts (user_id, table_name, id, data, client_updated_at, deleted_at, device_id)
      values (uid, p_table, p_id, cur.data, cur.client_updated_at, cur.deleted_at, cur.device_id);
    update public.records set data = p_data, client_updated_at = p_updated_at, deleted_at = p_deleted_at,
      rev = cur.rev + 1, change_seq = nextval('public.records_change_seq'), device_id = p_device
      where user_id = uid and table_name = p_table and id = p_id returning * into res;
    return jsonb_build_object('status', 'won', 'row', to_jsonb(res));
  end if;

  insert into public.record_conflicts (user_id, table_name, id, data, client_updated_at, deleted_at, device_id)
    values (uid, p_table, p_id, p_data, p_updated_at, p_deleted_at, p_device);
  return jsonb_build_object('status', 'lost', 'row', to_jsonb(cur));
end $$;
grant execute on function public.push_record(text, text, jsonb, bigint, bigint, bigint, text) to authenticated;
revoke execute on function public.push_record(text, text, jsonb, bigint, bigint, bigint, text) from anon, public;

-- Realtime: clients only use change events as a "pull now" signal.
do $$ begin
  alter publication supabase_realtime add table public.records;
exception when duplicate_object or undefined_object then null; end $$;
