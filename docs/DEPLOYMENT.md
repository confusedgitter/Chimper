# Deploying Chimper v1.0 (Vercel)

Chimper is a static single-page app (`dist/`). Nothing runs on a server except Supabase, which the browser talks to directly with the **anon key only**.

## What the repo already provides
- `vercel.json`: build (`npm run build && npm run verify:dist`), output `dist`, SPA fallback to `index.html` (real files and `/assets/*` are never rewritten), cache headers (hashed assets immutable; `sw.js`, `index.html`, `manifest.webmanifest` always revalidated, which is what makes updates reach users), basic security headers.
- `npm run verify:dist` (`scripts/verify-dist.mjs`): fails the build if the manifest/icons/service worker are wrong, if the service worker would skip waiting on its own, or if a `service_role` / `sb_secret_` key is anywhere in the output.
- Env handling (`src/db/supabaseEnv.ts`): values are trimmed; a missing, malformed or non-https URL, or a service-role/secret key, is ignored and the app runs local-only instead of crashing.
- Node: Vercel project setting must be **Node 22.x** (`engines` requires >= 22.12; also set in `.nvmrc`).

## 1. Supabase (one time)
The migration `supabase/migrations/0001_sync.sql` is already applied to the Chimper project. Nothing to change in the database for deployment. Do not touch the live project until you are ready for the auth settings below.

## 2. Vercel (one time)
1. Vercel > Add New > Project > import the GitHub repo. Framework preset: Vite (auto). Leave build/output as in `vercel.json`.
2. Settings > General > Node.js Version: 22.x.
3. Settings > Environment Variables (Production, and Preview if you want previews to sync):
   - `VITE_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = the **anon / publishable** key (Supabase > Project Settings > API). Never the `service_role` or secret key.
4. Deploy. Note the production URL, e.g. `https://chimper.vercel.app` (or your custom domain).

Env vars are compiled into the bundle at build time: after changing them, **redeploy**.

## 3. Supabase auth redirects (after you know the URL)
Supabase > Authentication > URL Configuration:
- **Site URL**: the production URL.
- **Redirect URLs** (allow-list): the production URL (with and without trailing `/`), `http://localhost:5173`, and for Preview deployments a wildcard such as `https://*-<your-vercel-team>.vercel.app/**`.

The app sends `window.location.origin + "/"` as the redirect for sign-up confirmation and password reset, so every origin you use must be listed or the email link falls back to the Site URL. Then test: sign up, open the confirmation email on the deployed URL, request a password reset and set a new password.

## 4. Verify the deployment
- `https://<url>/sw.js` and `/manifest.webmanifest` return 200 (not HTML).
- Reload a deep link such as `/m/projects`: the app loads (no 404).
- DevTools > Application: manifest shows 4 icons (2 any, 2 maskable), no installability warnings; service worker is activated.
- Go offline (DevTools > Network > Offline, or airplane mode) and reload: the app starts.

## Releasing an update
Push to the production branch. Open copies of the app check for a new version hourly and when they return to the foreground. When one is found a "A new version of Chimper is ready" bar appears with **Reload** and **Later**. Nothing reloads by itself, and local data and the sync queue are untouched. Closing every Chimper window and reopening also applies it.

## Install on iPhone (Safari, iOS 16.4+ recommended)
1. Open the production URL in **Safari** (not an in-app browser).
2. Share button > **Add to Home Screen** > Add.
3. Launch from the Home Screen icon: it opens full screen without Safari chrome.
4. Open it once while online so it can cache itself, then try airplane mode.
Notes: data created in the Home Screen app is separate from data in Safari tabs (iOS keeps them in different storage), so sign in from the installed app to sync, or use Settings > Data export/import. iOS may clear storage of sites unused for weeks; sync or export regularly. Real-iPhone behaviour (keyboard, safe areas, share sheet for backup) still needs a hands-on check.

## Install on Mac
- **Safari 17+ / macOS Sonoma+**: File > **Add to Dock**.
- **Chrome / Edge**: install icon in the address bar (or menu > Install Chimper / Save and Share > Install page as app).
Windows (Chrome/Edge) uses the same install icon.

## Local production check
```bash
npm ci && npm run build && npm run verify:dist && npm run preview
```
Service workers need `localhost` or https; test offline by stopping the preview server after the first load and reloading.
