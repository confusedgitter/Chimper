# Roadmap

## v1.0 (supported)
Dashboard, Daily Planner, Habits & Goals, Study / Work Tracker, Projects & Milestones, Personal Finance.

## Post-v1.0 (deferred, not built)
Fitness & Health, Sleep Tracking, Supplements & Routines, Journal & Reflection, Reading Tracker, Travel Planner.

Until they ship, these modules are registered with `ready: false` in `src/modules/registry.ts`:
- Off by default for new users; a saved choice always wins, so existing settings are untouched.
- Hidden from navigation and the dashboard; shown as "Coming soon" on the Modules page, in Settings, and on their own route (never a blank screen).
- No Dexie tables, no `SYNCED_TABLES` entries and no Supabase migrations are needed or added in v1.0.
- Their keys, features and widgets are reserved and stable, so shipping one later is: add tables in a new Dexie `version()`, add them to `SYNCED_TABLES`, build screens, set `ready: true`.

## Also not in v1.0
Smart suggestions, Projects "Timeline" view, planner time blocking, finance recurring expenses and reports, custom finance categories.
