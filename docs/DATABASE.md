# Data model (v1)

IndexedDB database `chimper` (Dexie). Every synced record has `SyncFields`: `id` (client UUID or fixed key), `userId?`, `createdAt`, `updatedAt`, `deletedAt?` (soft delete), `version`, `dirty` (0/1).

| Table | Key / indexes | Purpose |
|---|---|---|
| `settings` | `id`, `updatedAt`, `dirty` | `app` (accent, per-module enabled/nav/features/widgets), `layout:desktop`, `layout:mobile` |
| `syncQueue` | `++seq`, `[table+recordId]`, `createdAt` | Pending ops, one coalesced op per record |
| `meta` | `key` | `cursor` (last pulled `change_seq`), `deviceId`, `syncUserId`, `lastSyncedAt` |
| `conflicts` | `++id`, `[table+recordId]`, `at` | Local versions that lost a conflict, restorable in Settings (Dexie v2) |

Module data tables are added per module in new `version()` blocks.

**v4 (batch 4).** `projects` (`id, status, updatedAt, dirty`; name, description, startDate, targetDate, status, priority, statusBeforeArchive), `project_milestones` (`id, projectId, targetDate, updatedAt, dirty`; title, description, targetDate, done, completedAt). `tasks` gains optional `projectId` (indexed). Both new tables sync through the generic `records` table.

## Sync (batch 2)
Migration `supabase/migrations/0001_sync.sql` (idempotent; applied to the dedicated Chimper Supabase project on 2026-12-22). Tables:
- `records(user_id, table_name, id, data jsonb, client_updated_at, deleted_at, rev, change_seq, device_id)`, PK `(user_id, table_name, id)`. One generic table mirrors every synced Dexie table; new modules need no migration, just an entry in `SYNCED_TABLES` (`src/sync/engine.ts`).
- `record_conflicts`: losing versions, never dropped. `sync_state(user_id, last_seq)`: per-user change counter.

**Security.** RLS on all three tables. `authenticated` has `SELECT` only (own rows) on `records`/`record_conflicts` and nothing on `sync_state`; `anon` has nothing. There are no write policies or DML grants, so every write goes through `push_record()`: `SECURITY DEFINER`, `search_path = ''`, explicit `auth.uid()` null check, every row filtered by `uid`, input validation (table-name pattern, id length, object-only JSON under 1 MB), `EXECUTE` revoked from `public`/`anon`. Browser uses only the anon key.

**Write semantics.** Client sends the `rev` it last saw. Identical content to the stored row (duplicate retry after a lost response) = `ok`, no new revision. Matching rev = `ok`. Mismatch and newer client time = `won` (previous server version saved). Mismatch and older = `lost` (client version saved, client adopts the server row). Deletes are tombstones and follow the same rules (a newer edit beats an older delete and vice versa).

**Cursor.** `change_seq` comes from the per-user counter in `sync_state`; incrementing it row-locks the user until commit, so a user's writes are serialised and seq order equals commit order. A global sequence cannot give that (nextval order != commit order), and a `> cursor` pull could permanently skip a late-committing lower value. The counter is monotonic and commit-ordered but may have gaps (duplicate retries and losing writes consume a value without changing a row); gaps are harmless. The client advances `cursor` only after a page is applied; a failed pull resumes from the last applied page. Realtime only signals "pull now".

**Client flow.** Write -> Dexie + coalesced `syncQueue` op -> debounced push in order -> pull. Triggers: local change, `online`, tab focus, 60 s timer, Realtime; backoff retry offline/error. Edits made during an in-flight push stay dirty and re-queued. A pulled row older than an unpushed local edit is ignored (push resolves it); a newer one is adopted and the local version goes to `conflicts` (restorable in Settings).

**Accounts.** `meta.syncUserId/syncUserEmail` record the owner of the local data. First sign-in on a device uploads existing local data. A different account never clears anything automatically: sync pauses and a dialog offers "Back up and switch" (snapshot saved to separate IndexedDB `chimper-backups`, JSON download, then switch) or "Cancel and sign out" (nothing touched). Snapshots are listed/downloadable/deletable in Settings and never auto-deleted.

**Password reset.** Reset/confirm emails redirect to `origin + BASE_URL` (must be in Supabase Auth redirect allow-list). `PASSWORD_RECOVERY` is captured by a listener registered at module load (so the event during client init isn't missed) and opens a "Set a new password" dialog (`updateUser`).

## Tests
`npm test` (engine + auth, fake remote mirroring `push_record`). `npm run test:sql` spins up a throwaway local Postgres (needs server binaries and a `postgres` OS user) and runs `supabase/tests/sync.sql` (RLS/grants, conflicts, deletes, retries, validation) and `cursor_concurrency.sh` (a reader never sees seq N+1 while seq N is uncommitted).
