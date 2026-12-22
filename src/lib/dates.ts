/** Local-calendar date helpers. Dates are 'YYYY-MM-DD' strings in the user's LOCAL time zone (never UTC). */
const p2 = (n: number) => String(n).padStart(2, '0')
export const dateKey = (d: Date = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
export const parseKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d) }
export const addDays = (k: string, n: number) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d) }
export const weekdayOf = (k: string) => parseKey(k).getDay() // 0 = Sunday
/** Monday-based week start. */
export const weekStart = (k: string) => addDays(k, -((weekdayOf(k) + 6) % 7))
export const weekDays = (k: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(k), i))
export const daysBetween = (a: string, b: string) => Math.round((parseKey(b).getTime() - parseKey(a).getTime()) / 86_400_000)
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const fmtDate = (k: string, today = dateKey()) => {
  if (k === today) return 'Today'
  if (k === addDays(today, 1)) return 'Tomorrow'
  if (k === addDays(today, -1)) return 'Yesterday'
  return parseKey(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}
export const fmtTime = (t: string) => { const [h, m] = t.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }
export const fmtDuration = (sec: number) => {
  const m = Math.round(sec / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${p2(m % 60)}m`
}
