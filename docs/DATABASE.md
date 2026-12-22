# Data model (v1)

IndexedDB database `chimper` (Dexie). Every synced record has `SyncFields`: `id` (client UUID or fixed key), `userId?`, `createdAt`, `updatedAt`, `deletedAt?` (soft delete), `version`, `dirty` (0/1).

| Table | Key / indexes | Purpose |
|---|---|---|
| `settings` | `id`, `updatedAt`, `dirty` | `app` (accent, per-module enabled/nav/features/widgets), `layout:desktop`, `layout:mobile` |
| `syncQueue` | `++seq`, `[table+recordId]`, `createdAt` | Pending ops, one coalesced op per record |
| `meta` | `key` | `cursor` (last pulled `change_seq`), `deviceId`, `syncUserId`, `lastSyncedAt` |
| `conflicts` | `++id`, `[table+recordId]`, `at` | Local versions that lost a conflict, restorable in Settings (Dexie v2) |

Module data tables are added per module in new `version()` blocks.

## Sync (batch 2)
Migration: `supabase/migrations/0001_sync.sql`. Two Postgres tables, both RLS-protected (`user_id = auth.uid()`, anon has no access):
- `records(user_id, table_name, id, data jsonb, client_updated_at, deleted_at, rev, change_seq, device_id)`, PK `(user_id, table_name, id)`. One generic table mirrors every synced Dexie table, so new modules need no migration; add the Dexie table name to `SYNCED_TABLES` in `src/sync/engine.ts`.
- `record_conflicts`: losing versions, never silently dropped.

Writes go through RPC `push_record(...)`. Client sends the `rev` it last saw: match = `ok`; mismatch and newer client time = `won` (old server version saved); mismatch and older = `lost` (client's version saved, client adopts server row). Pull is `change_seq > cursor`. Realtime only signals "pull now".

Client flow: write -> Dexie + coalesced `syncQueue` op -> debounced push in queue order -> pull. Triggers: local change, `online`, tab focus, 60s interval, Realtime; exponential retry offline/error. First sign-in uploads existing local data; signing in as a different user clears the previous local copy. Local pull conflicts (remote newer than an unpushed edit) store the local version in `conflicts`.
