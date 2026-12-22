# TODO
## Batch 1 (done): shell, design system, registry, settings, Dexie foundation, dashboard
## Batch 2 (done): Supabase auth + RLS, sync engine, conflicts, status UI
- Review fixes done: definer RPC + minimal grants, per-user gapless cursor, account-switch backup flow, recovery dialog, conflict tests.
- Pending (manual): apply migration, allow-list redirect URLs, 2-device test incl. real reset email; sync of future module tables; conflict UI for server-side `record_conflicts`; restore snapshot into account
## Batch 3 (done, merged in PR #2): Daily Planner, Habits & Goals, Study/Work
- Tables `tasks`, `habits`, `habit_entries`, `goals`, `focus_sessions` (Dexie v3, all in SYNCED_TABLES). Writes go through `src/db/records.ts`.
- Limitations: subtask completion on recurring tasks is not per-date; running focus timer is device-local (only finished sessions sync); no time-blocking view; no push/notification reminders; not yet verified on a real iPhone/2-device sync.
## UX follow-up (done, merged in PR #3): prominent dashboard links, habit edit, Goals deep link
## Batch 4 (done, in review): Projects & Milestones
- Tables `projects`, `project_milestones` (Dexie v4, in SYNCED_TABLES, generic Supabase `records`, no migration); `tasks.projectId` (optional, indexed). Writes via `src/db/records.ts`; domain ops in `src/db/projectsRepo.ts`; reads `useProjects`/`useMilestones` in `src/stores/live.ts`.
- UI: `/m/projects` (list: Active / All / Completed & archived; detail via `?project=<id>`), milestones add/edit/complete/reopen/delete, archive/restore (status flip only, nothing cascades). Planner: project filter (`?project=<id|none>`), project select in task editor, project chip on tasks, link from project to its tasks. Dashboard widgets `projects:active` and `projects:deadlines` are live and link to the project.
- Progress = milestones done/total when milestones exist, else linked one-off tasks. Recurring tasks and subtasks are not counted in project task counts.
- Not done / limits: the "Timeline" feature toggle has no view yet; projects cannot be hard-deleted (archive only); milestones are ordered by date, no manual reordering; disabling Projects hides the filter/editor field but keeps links and data.
- Verified: typecheck, lint, 39 unit tests (15 new), production build, scripted headless-Chrome smoke test (create project, milestones, complete, link task, planner filter, dashboard, desktop 1280px and mobile 390px, no overflow or console errors). Not verified: real iPhone, 2-device sync of the new tables, visual check of the project widgets in a populated dashboard.
## Batch 5: remaining modules (finance, journal, fitness, sleep, supplements, reading, travel), smart suggestions, analytics
## Batch 6: PWA/iPhone testing, offline polish
Known: widgets for modules outside Batch 3 are placeholders; their pages are stubs.
