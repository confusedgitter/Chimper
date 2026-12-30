// Checks the production build before it is deployed. Run after `npm run build`: node scripts/verify-dist.mjs [dir]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dist = resolve(process.argv[2] ?? 'dist')
const problems = []
const fail = (m) => problems.push(m)
const read = (f) => readFileSync(join(dist, f), 'utf8')
const walk0 = (d) => (existsSync(d) ? readdirSync(d).map((n) => join(d, n)) : [])
const file = (src) => join(dist, src.replace(/^\//, ''))

if (!existsSync(join(dist, 'index.html'))) { console.error(`No build at ${dist}. Run npm run build first.`); process.exit(1) }

// Manifest
const manifest = JSON.parse(read('manifest.webmanifest'))
if (manifest.display !== 'standalone') fail('manifest.display must be "standalone"')
if (manifest.start_url !== '/' || manifest.scope !== '/') fail('manifest start_url and scope must be "/"')
if (!manifest.name || !manifest.short_name) fail('manifest needs name and short_name')
const purposes = new Set()
for (const icon of manifest.icons ?? []) {
  const path = file(icon.src)
  if (!existsSync(path)) { fail(`icon missing: ${icon.src}`); continue }
  const b = readFileSync(path)
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20)
  if (`${w}x${h}` !== icon.sizes) fail(`icon ${icon.src} is ${w}x${h}, manifest says ${icon.sizes}`)
  for (const p of (icon.purpose ?? 'any').split(' ')) purposes.add(`${p}:${icon.sizes}`)
}
for (const need of ['any:192x192', 'any:512x512', 'maskable:192x192', 'maskable:512x512']) if (!purposes.has(need)) fail(`manifest lacks icon ${need}`)

// index.html and the files it uses
const html = read('index.html')
for (const m of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) if (!existsSync(file(m[1]))) fail(`index.html references a missing file: ${m[1]}`)
if (!/rel="apple-touch-icon"/.test(html) || !existsSync(join(dist, 'apple-touch-icon.png'))) fail('apple-touch-icon missing')
if (!/rel="manifest"/.test(html)) fail('index.html does not link the manifest')

// Service worker: must exist, precache the shell, and only skip waiting on request (user-controlled reload)
if (!existsSync(join(dist, 'sw.js'))) fail('sw.js missing')
else {
  const sw = read('sw.js')
  if (!sw.includes('index.html')) fail('sw.js does not precache index.html')
  if (!sw.includes('NavigationRoute')) fail('sw.js has no navigation fallback (offline start would fail)')
  if (!sw.includes('SKIP_WAITING')) fail('sw.js does not wait for a SKIP_WAITING message')
  const outsideHandler = sw.replace(/"SKIP_WAITING"===[^;]*?self\.skipWaiting\(\)/, '')
  if (/skipWaiting\(\)/.test(outsideHandler)) fail('sw.js calls skipWaiting() on its own: updates would not wait for the user')
}

// Fonts: Nunito is self-hosted, precached for offline use, and nothing loads a font from a third party
const css = walk0(join(dist, 'assets')).filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n')
if (!/font-family:\s*["']?Nunito/.test(css)) fail('Nunito @font-face missing from built CSS')
if (/fonts\.(googleapis|gstatic)\.com|use\.typekit|fonts\.bunny/.test(css + html)) fail('a font is loaded from a third-party host')
if (/fredoka|serif/i.test(css.replace(/sans-serif/gi, ''))) fail('serif or Fredoka typography found in built CSS')
if (existsSync(join(dist, 'sw.js'))) {
  const sw = read('sw.js')
  for (const w of ['400', '600', '700', '800']) if (!new RegExp(`nunito-latin-${w}-normal[^"']*\\.woff2`).test(sw)) fail(`sw.js does not precache Nunito ${w} (latin) for offline use`)
}

// Secrets: a service-role / secret key must never be in anything that is served
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p] })
for (const p of walk(dist)) {
  if (!/\.(js|css|html|json|webmanifest|map|txt)$/.test(p)) continue
  const text = readFileSync(p, 'utf8')
  if (/sb_secret_[A-Za-z0-9_-]+/.test(text)) fail(`secret key found in ${p.slice(dist.length + 1)}`)
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.([A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]+/g)) {
    try { if (JSON.parse(Buffer.from(m[1], 'base64url').toString()).role === 'service_role') fail(`service_role key found in ${p.slice(dist.length + 1)}`) } catch { /* not a JWT */ }
  }
}

if (problems.length) { console.error('Build check FAILED:\n- ' + problems.join('\n- ')); process.exit(1) }
console.log(`Build check passed (${dist}): manifest, icons, service worker, index.html, Nunito fonts, no secret keys.`)
