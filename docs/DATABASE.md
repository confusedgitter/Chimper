# Data model

IndexedDB database `chimper` (Dexie). Every synced record has `SyncFields`: `id` (client UUID or fixed key), `userId?`, `createdAt`, `updatedAt`, `deletedAt?` (soft delete), `version`, `dirty` (0/1).

| Table | Key / indexes | Purpose |
|---|---|---|
| `settings` | `id`, `updatedAt`, `dirty` | `app` (accent, per-module enabled/nav/features/widgets), `layout:desktop`, `layout:mobile` |
| `syncQueue` | `++seq`, `[table+recordId]`, `createdAt` | Pending ops, one coalesced op per record |
| `meta` | `key` | `cursor` (last pulled `change_seq`), `deviceId`, `syncUserId`, `ownerEpoch` (bumped on every account switch), `switching` (switch lock), `lastSyncedAt` |
| `conflicts` | `++id`, `[table+recordId]`, `at` | Local versions that lost a conflict, restorable in Settings (Dexie v2) |

Module data tables are added per module in new `version()` blocks.

**v4 (batch 4).** `projects` (`id, status, updatedAt, dirty`; name, description, startDate, targetDate, status, priority, statusBeforeArchive), `project_milestones` (`id, projectId, targetDate, updatedAt, dirty`; title, description, targetDate, done, completedAt). `tasks` gains optional `projectId` (indexed). Both new tables sync through the generic `records` table.

**v5 (batch 5, Personal Finance).** New tables only (3 tables); existing tables untouched. All sync through the generic `records` table (listed in `SYNCED_TABLES`). Money is **integer paise** (INR); dates are local `YYYY-MM-DD`.
| Table | Key / indexes | Fields |
|---|---|---|
| `finance_transactions` | `id, date, type, categoryId, updatedAt, dirty` | `type` (`income`/`expense`), `amountPaise` (int > 0), `date`, `categoryId` (built-in id valid for `type`), `note?` |
| `finance_budgets` | `id, month, updatedAt, dirty` | `id` = `${month}:${categoryId \| 'overall'}` (so one budget per month+category), `month` (`YYYY-MM`), `categoryId?` (expense category; absent = overall), `amountPaise` (int > 0) |
| `finance_savings_goals` | `id, updatedAt, dirty` | `name`, `targetPaise` (int > 0), `openingPaise` (int >= 0: amount already saved when the goal was set up; v5 stored this as a mutable `savedPaise`, see v6), `targetDate?` |

**v6 (batch 5).** Adds `finance_savings_contributions` (`id, goalId, date, updatedAt, dirty`; `goalId`, `amountPaise` int > 0, `date` local YYYY-MM-DD). The v5 block is unchanged. The v6 upgrade copies each v5 goal's `savedPaise` into `openingPaise` (0 if missing/invalid), removes `savedPaise`, bumps `version`/`updatedAt`, sets `dirty` and re-queues exactly one sync op per goal (soft-deleted goals included) so other devices receive the new shape; nothing is deleted or cleared and other tables are untouched. A goal row pulled from a not-yet-upgraded device that still has `savedPaise` is read as its opening amount.
Deletes are soft (`deletedAt`). Budgets are deleted/revived by their deterministic id.

**Savings contribution model.** A goal has no mutable running total. Contributions are **append-only records** (own id, `goalId`, paise, date), so rapid taps and additions from several devices are separate rows that all survive sync instead of overwriting one shared number. Saved total = `openingPaise` + sum of the goal's non-deleted contributions; complete when saved >= target, progress capped at 100%. A wrong contribution is soft-deleted (tombstone, syncs). Editing a goal changes only its own fields (name, target, opening amount, date); concurrent edits of the *goal record itself* are still last-write-wins via the normal conflict path. Removing a goal hides it and keeps its contribution rows (not shown, not deleted). There is no "withdraw": correct by deleting the contribution or lowering the opening amount.

**Budget threshold.** A budget is "near limit" from 85% spent (`NEAR_LIMIT_PERCENT` in `src/modules/finance/logic.ts`, integer comparison `spent*100 >= limit*85`) up to and including 100%; above 100% it is "exceeded".

**Amount input.** `parseRupees` accepts plain digits or Indian grouping (`1,234`, `12,34,567`), optional leading `₹`, at most 2 decimals, > 0 (or >= 0 where allowed), at most Rs 100 crore. Malformed grouping (`1,2`, `1,234,567`) is rejected.

## Sync (batch 2)
Migration `supabase/migrations/0001_sync.sql` (idempotent; applied to the dedicated Chimper Supabase project on 2026-12-22). Tables:
- `records(user_id, table_name, id, data jsonb, client_updated_at, deleted_at, rev, change_seq, device_id)`, PK `(user_id, table_name, id)`. One generic table mirrors every synced Dexie table; new modules need no migration, just an entry in `SYNCED_TABLES` (`src/sync/engine.ts`).
- `record_conflicts`: losing versions, never dropped. `sync_state(user_id, last_seq)`: per-user change counter.

**Security.** RLS on all three tables. `authenticated` has `SELECT` only (own rows) on `records`/`record_conflicts` and nothing on `sync_state`; `anon` has nothing. There are no write policies or DML grants, so every write goes through `push_record()`: `SECURITY DEFINER`, `search_path = ''`, explicit `auth.uid()` null check, every row filtered by `uid`, input validation (table-name pattern, id length, object-only JSON under 1 MB), `EXECUTE` revoked from `public`/`anon`. Browser uses only the anon key.

**Write semantics.** Client sends the `rev` it last saw. Identical content to the stored row (duplicate retry after a lost response) = `ok`, no new revision. Matching rev = `ok`. Mismatch and newer client time = `won` (previous server version saved). Mismatch and older = `lost` (client version saved, client adopts the server row). Deletes are tombstones and follow the same rules (a newer edit beats an older delete and vice versa).

**Cursor.** `change_seq` comes from the per-user counter in `sync_state`; incrementing it row-locks the user until commit, so a user's writes are serialised and seq order equals commit order. A global sequence cannot give that (nextval order != commit order), and a `> cursor` pull could permanently skip a late-committing lower value. The counter is monotonic and commit-ordered but may have gaps (duplicate retries and losing writes consume a value without changing a row); gaps are harmless. The client advances `cursor` only after a page is applied; a failed pull resumes from the last applied page. Realtime only signals "pull now".

**Client flow.** Write -> Dexie + coalesced `syncQueue` op -> debounced push in order -> pull. Triggers: local change, `online`, tab focus, 60 s timer, Realtime; backoff retry offline/error. Edits and deletes made during an in-flight push are never overwritten by its response: they stay dirty and queued for their own push, including when the server answers `lost` (the old `rev` is kept so the server compares the newer edit with its winner). A pulled row older than an unpushed local edit is ignored (push resolves it); a newer one is adopted and the local version goes to `conflicts` (restorable in Settings).

**Stuck records.** A push rejected for the record's own content (SQLSTATE class 22 or 23, 54000/54001, or HTTP 413) is held: the op stays in `syncQueue` with `failedAt`, `error` (unindexed, no schema version) and the record stays dirty. Other records and pulls continue. It is retried after an hour, on "Retry", or as soon as the record is edited. Failures that could affect every record (network, auth, permission, any HTTP 5xx) never hold anything; the push stops there (pulls continue) and retries with backoff. So a record that alone provokes a 500 delays the ones behind it until it is edited or the server is fixed.

**Retry and status.** Backoff is 5s doubling to 5 minutes; the interval, edits, focus and Realtime wait for it. Success, reconnect or "Sync now" reset it. HTTP 403 / `42501` is `permission`; 401 and `28000` are `auth`. UI wording is in `src/stores/syncStatus.ts`.

**Accounts.** `meta.syncUserId/syncUserEmail` record the owner of the local data. First sign-in on a device uploads existing local data. A different account never clears anything automatically: sync pauses and a dialog offers "Back up and switch" or "Cancel and sign out" (nothing touched). Snapshots are listed/downloadable/deletable in Settings and never auto-deleted.

**Account switch.** In order: (1) take the `switching` lock, which refuses local writes (it expires after 2 minutes so a killed tab cannot block saving); (2) build the export with a running timer written into it as a finished session of the outgoing account (paused time excluded) under the timer's stable id `focus:<sid>`, leaving the live timer and tables untouched; (3) save the snapshot to `chimper-backups` and read it back (table checksum, and the queue and conflict contents); (4) confirm the target account is still signed in and the timer and queue are unchanged since the export (else back up again), then in one transaction clear the data and the timer, set the new owner, bump `ownerEpoch` and release the lock. Any failure leaves the data, including a running or paused timer, with its owner exactly as it was. The session exists only in the snapshot, like any other unsynced change of the outgoing account. Its id is the same whichever way the timer ends (retried switch, restored snapshot, ordinary Finish), so it never becomes two sessions.

**Isolation rules.** A sync run is bound to `(syncUserId, ownerEpoch)` and every write it makes checks both inside the same transaction. Each request attaches the token of the run's account and is not sent if another account is signed in. A page adopts the owner (`syncUserId` and `ownerEpoch`) at start; if either changes underneath it, its writes are refused until reload (linking unowned data to the account signed in on that page does not count). A page signed in to a different account than the owner cannot write. Any new local write path must use `userWrite()` (`src/db/owner.ts`). Not covered: a tab still running an older app version.

**Password reset.** Reset/confirm emails redirect to `origin + BASE_URL` (must be in Supabase Auth redirect allow-list). `PASSWORD_RECOVERY` is captured by a listener registered at module load (so the event during client init isn't missed) and opens a "Set a new password" dialog (`updateUser`).

## Tests
`npm test` (engine + auth, fake remote mirroring `push_record`). `npm run test:sql` spins up a throwaway local Postgres (needs server binaries and a `postgres` OS user) and runs `supabase/tests/sync.sql` (RLS/grants, conflicts, deletes, retries, validation) and `cursor_concurrency.sh` (a reader never sees seq N+1 while seq N is uncommitted).

## Backup & restore (batch 6B)
- **File:** JSON, `app: 'chimper'`, `format: 1`. Fields: `exportedAt`, `userId`, `email`, `tables` (every synced table, including tombstones and `settings`), `pendingQueue` and `conflicts` (informational; ignored on restore). Optional additive fields: `dbVersion` (Dexie version of the exporter), `counts` (records per table) and `checksum` (`sha256:<hex>` of the canonical, key-sorted JSON of `tables`). The local-only running timer (`meta.activeFocus`) is not exported.
- **Compatibility:** files without `dbVersion`/`counts`/`checksum` (older format 1) import fine, unverified. `format` other than 1, or `dbVersion` newer than this build, is refused with an "update Chimper" message. Unknown tables are ignored and reported. Legacy v5 savings goals (`savedPaise`) are migrated to `openingPaise` on import.
- **Integrity, not authenticity:** the checksum detects damage/truncation/edits-by-accident. Anyone can regenerate it, so it proves nothing about who made the file. Backups are unencrypted.
- **Restore = merge only** (`src/sync/restore.ts`): no local record -> add; backup strictly newer -> update and save the displaced local version to `conflicts`; local newer/equal -> skip. Nothing is ever deleted (tombstones are ordinary records and follow the same rule). Applied records are dirty + queued with the local `rev` kept, so sync arbitrates. A pre-restore snapshot goes to `chimper-backups` first (restore aborts if it cannot be saved), then everything applies in ONE transaction. A backup from a different account than the bound `syncUserId` needs explicit confirmation.
- **Failure handling:** `src/db/health.ts` classifies open/write errors; failed open shows `StorageErrorScreen` (retry, snapshot download) instead of a blank page; `versionchange`/`blocked` and write failures show non-blocking banners (never an automatic reload). The `chimper:seen` localStorage marker is a best-effort hint only ("possibly cleared"), never proof, and nothing acts on it automatically.
