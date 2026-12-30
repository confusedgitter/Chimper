# Chimper: working notes

Pink/plum glassmorphism Life OS. PWA, local-first. Concise replies; report completions and errors only.

## Rules
- Node >= 22.12 (`.nvmrc`, `engines`); tests (Vitest 5) fail on older Node.
- Build in batches, foundation first. Never build all modules at once.
- Supabase: only URL + anon key via `.env.local` (gitignored, see `.env.example`). Never commit keys or put a service-role key in frontend code.
- Disabling a module never deletes data. "Reset module" resets settings only.
- DB logic lives in `src/db` (no UI imports). UI reads state via `src/stores`.
- Ask before major architecture changes. Strict TS, minimal dependencies.

## Layout
- `src/modules/registry.ts`: single source of truth for modules, features, widgets. Nav, dashboard and settings all read it. Widget keys are `moduleId:widgetId` and must stay stable (saved layouts depend on them).
- `src/stores/settings.ts`: Zustand store, persisted to Dexie (`settings` table: `app`, `layout:desktop`, `layout:mobile`). `normalise()` merges saved settings with registry defaults, so adding modules/features/widgets is safe.
- `src/db`: Dexie schema (`version()` blocks are append-only), settings repo with coalesced sync queue.
- `src/dashboard`: RGL grid, 12 cols desktop / 2 cols mobile, layouts stored per device mode. Drag/resize only in Customise mode.
- `src/design/ui.tsx`: Glass, Toggle, Button, PageHeader. Theme tokens and accent variables in `src/index.css`.

- `src/sync`: engine (push queue/pull/conflicts, no UI), `remote.ts` transport, `controller.ts` triggers + Realtime. Stores: `auth`, `sync`. SQL in `supabase/migrations`.

## Adding a module
Add to `MODULES`, add tables in a new Dexie `version()`, add the table to `SYNCED_TABLES`, build screens under `src/modules/<id>/`, route in `App.tsx`.

## Batch 3 data model
- `src/db/records.ts` is the one write path for module tables (stamps sync fields, marks dirty, coalesces the queue op, soft-deletes). Domain actions live in `src/db/productivityRepo.ts`; UI reads via hooks in `src/stores/live.ts`.
- Dates are local `YYYY-MM-DD` strings (`src/lib/dates.ts`); never use `toISOString()` for calendar days.
- `tasks`: recurring tasks are ONE record (`recurrence` + per-date `doneDates`); subtasks use `parentId`; `context` (general/study/work/personal) links planner to study. `habit_entries` id is `${habitId}:${date}` (unchecking soft-deletes). `focus_sessions.taskId` references a task. Running timer is local-only in `meta.activeFocus`.
- Dashboard widgets: `src/dashboard/widgets.tsx` + `widgetMap.ts` (key = registry widget key).

## Batch 4 data model (Projects)
- `projects` (status planning/active/on_hold/completed/archived; archiving stores `statusBeforeArchive`, restore reads it) and `project_milestones` (`projectId`, `done`, `completedAt`). Milestones are soft-deleted; projects are never deleted. `tasks.projectId` links the planner (single source of tasks) to a project. Logic in `src/modules/projects/logic.ts`; deep links `/m/projects?project=<id>` and `/m/planner?project=<id|none>`.

## Batch 5 data model (Finance)
- `finance_transactions`, `finance_budgets`, `finance_savings_goals` (Dexie v5) and `finance_savings_contributions` (Dexie v6). All money is **integer paise**; convert only at input/display (`src/modules/finance/money.ts`). Domain ops + validation in `src/db/financeRepo.ts`; pure calculations in `src/modules/finance/logic.ts`; built-in category ids in `categories.ts` (keep stable).
- Budgets use deterministic ids `${YYYY-MM}:${categoryId|'overall'}` via `putRecord`, so edits never duplicate. Spending = expense transactions only. Recurring expenses and Reports are not implemented (their toggles are not in the registry).
- Savings: contributions are **append-only records** (`finance_savings_contributions`: `goalId`, `amountPaise`, `date`; soft-deleted to correct), never a mutable total. Saved = `openingPaise` + live contributions (`goalProgress`/`savedPaise` in `logic.ts`). v5 goals had a mutable `savedPaise`; the v6 upgrade moves it to `openingPaise`, and `openingOf()` still reads a legacy `savedPaise` from rows synced from un-upgraded devices; `editSavingsGoal` normalises such a row on save. Never edit the v5/v6 blocks in `src/db/schema.ts`.

## Batch 6B (storage safety, backup/restore)
- Backup file format + validation: `src/db/backupSchema.ts` (pure). Restore: `src/sync/restore.ts` is merge-only (never deletes; newer-wins; displaced local to `conflicts`; pre-restore snapshot; one transaction). Format and rules are in `docs/DATABASE.md`. Never add a replace-everything mode without asking.
- `src/db/health.ts` classifies IndexedDB failures; `src/stores/storage.ts` holds status for `StorageErrorScreen`, `StorageBanner`, `DataPanel` (Settings). Write paths (`records.ts`, `settingsRepo.ts`) report failures via `reportWriteFailure` and still rethrow.

## Account isolation
- Every local write of account data goes through `userWrite()` in `src/db/owner.ts` (module records via `records.ts` already do). Sync writes use `ownedWrite()` in `engine.ts`. Never write account data outside these; `ownerEpoch` rules are in `docs/DATABASE.md`.

## Mobile layout (Batch 6D)
- Touch-first sizing is `max-md` by default: controls are ≥44px and fields 16px below `md` (`fieldCls`, `Button size`), desktop sizes unchanged. Grids need `grid-cols-1` and long user text needs `[overflow-wrap:anywhere]`/`min-w-0`.
- Dialogs/sheets call `useScrollLock()` (`src/lib/overlay.ts`, locks the `data-scroll-root` element in `Shell`, ref-counted); `Sheet` also fits the visual viewport above the keyboard.
- Dashboard grid measures its container before first render (`measureBeforeMount`).
- Widgets declare `minH` in the registry (rows needed to show fixed content). `resolveLayout` lifts saved heights up to it (never shrinks, never rewrites storage), so a new default size never needs a layout migration.

## Deployment (Batch 8)
- SW is `registerType: 'prompt'`; only `UpdatePrompt` activates a waiting worker. Never switch back to `autoUpdate` (it would reload/replace pages mid-edit). `npm run verify:dist` guards this plus manifest/icons/secrets and runs in Vercel's build. Env validation lives in `src/db/supabaseEnv.ts`. Details in `docs/DEPLOYMENT.md`.

## Typography (Batch 9)
- Nunito only, self-hosted via `@fontsource/nunito` (latin + latin-ext, weights 400/600/700/800 imported in `src/index.css`; woff2 is precached by the SW and `verify:dist` checks it). No serif, no other font, no tagline anywhere.
- Roles: wordmark/h1 800 (`.wordmark`, base `h1`), card headings h2-h4 700, nav/labels 600 (`font-medium` is remapped to 600), body 400, buttons 700, figures `.stat` (700, tabular). Tabular numerals are on globally. Don't add weights outside 400/600/700/800.
