# Chimper: working notes

Pink/plum glassmorphism Life OS. PWA, local-first. Concise replies; report completions and errors only.

## Rules
- Build in batches, foundation first. Never build all modules at once.
- No Supabase credentials in the repo until the DB structure is agreed. Never put a service-role key in frontend code.
- Disabling a module never deletes data. "Reset module" resets settings only.
- DB logic lives in `src/db` (no UI imports). UI reads state via `src/stores`.
- Ask before major architecture changes. Strict TS, minimal dependencies.

## Layout
- `src/modules/registry.ts`: single source of truth for modules, features, widgets. Nav, dashboard and settings all read it. Widget keys are `moduleId:widgetId` and must stay stable (saved layouts depend on them).
- `src/stores/settings.ts`: Zustand store, persisted to Dexie (`settings` table: `app`, `layout:desktop`, `layout:mobile`). `normalise()` merges saved settings with registry defaults, so adding modules/features/widgets is safe.
- `src/db`: Dexie schema (`version()` blocks are append-only), settings repo with coalesced sync queue.
- `src/dashboard`: RGL grid, 12 cols desktop / 2 cols mobile, layouts stored per device mode. Drag/resize only in Customise mode.
- `src/design/ui.tsx`: Glass, Toggle, Button, PageHeader. Theme tokens and accent variables in `src/index.css`.

## Adding a module
Add to `MODULES`, add tables in a new Dexie `version()`, build screens under `src/modules/<id>/`, route in `App.tsx`.
