# Data model (v1)

IndexedDB database `chimper` (Dexie). Every synced record has `SyncFields`: `id` (client UUID or fixed key), `userId?`, `createdAt`, `updatedAt`, `deletedAt?` (soft delete), `version`, `dirty` (0/1).

| Table | Key / indexes | Purpose |
|---|---|---|
| `settings` | `id`, `updatedAt`, `dirty` | `app` (accent, per-module enabled/nav/features/widgets), `layout:desktop`, `layout:mobile` |
| `syncQueue` | `++seq`, `[table+recordId]`, `createdAt` | Pending ops, one coalesced op per record |
| `meta` | `key` | Sync cursors, device id (batch 2) |

Module data tables are added per module in new `version()` blocks.

## Planned sync (batch 2, not implemented)
Mirrored Postgres tables with `user_id = auth.uid()` RLS. Push queue in order, pull `updated_at > cursor`, last-write-wins on `updated_at` with the losing version stored for recovery, Realtime only triggers a pull, anon key only.
