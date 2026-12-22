# Chimper
Your Life. Your System. Your Rules. A local-first personal Life OS (installable PWA).

```
npm install
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build
npm run lint
```

Stack: React 19, TypeScript (strict), Vite, Tailwind v4, Dexie/IndexedDB, Zustand, Motion, Recharts, Lucide, react-grid-layout, vite-plugin-pwa. Supabase arrives in batch 2 (no credentials are used yet).

See `CLAUDE.md` for architecture and conventions, `docs/DATABASE.md` for the data model, `TODO.md` for status.

## Cloud sync setup
1. Supabase: run `supabase/migrations/0001_sync.sql` in the SQL editor.
2. Auth: enable Email provider; add your site URLs (e.g. `http://localhost:5173`, deployed origin) under Authentication > URL Configuration.
3. `cp .env.example .env.local`, fill `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (anon/publishable key only), restart `npm run dev`.
4. Realtime: confirm `records` is in the `supabase_realtime` publication (the migration adds it).
5. `npm test` runs the sync engine tests.
