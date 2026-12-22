# TODO
## Batch 1 (done): shell, design system, registry, settings, Dexie foundation, dashboard
## Batch 2 (done): Supabase auth + RLS, sync engine, conflicts, status UI
- Review fixes done: definer RPC + minimal grants, per-user gapless cursor, account-switch backup flow, recovery dialog, conflict tests.
- Pending (manual): apply migration, allow-list redirect URLs, 2-device test incl. real reset email; sync of future module tables; conflict UI for server-side `record_conflicts`; restore snapshot into account
## Batch 3 (done, in review): Daily Planner, Habits & Goals, Study/Work
- Tables `tasks`, `habits`, `habit_entries`, `goals`, `focus_sessions` (Dexie v3, all in SYNCED_TABLES). Writes go through `src/db/records.ts`.
- Limitations: subtask completion on recurring tasks is not per-date; running focus timer is device-local (only finished sessions sync); no time-blocking view; no push/notification reminders; not yet verified on a real iPhone/2-device sync.
## Batch 4: remaining modules, smart suggestions, analytics
## Batch 5: PWA/iPhone testing, offline polish
Known: widgets for modules outside Batch 3 are placeholders; their pages are stubs.
