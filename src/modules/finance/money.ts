/** Money helpers. Amounts are integer paise everywhere except the input/display boundary (INR only). */
export const MAX_PAISE = 100_000_000_000 // ₹100 crore: far below Number.MAX_SAFE_INTEGER, rejects typos

export type ParseResult = { ok: true; paise: number } | { ok: false; error: string }

/** Valid Indian digit grouping of the integer part: 1,234 / 12,345 / 1,23,456 / 12,34,567 (2-digit groups, final group of 3). */
const INDIAN_GROUPED = /^\d{1,2}(,\d{2})*,\d{3}$/

/**
 * Parse a user-typed rupee amount to integer paise using string maths only (no float rounding).
 * Accepts plain digits ("1250.5", ".5") or Indian comma grouping ("1,250.50", "12,34,567"), with an optional
 * leading "₹". Malformed grouping ("1,2", "1,2345", "1,234,567") is rejected, not guessed at.
 * By default the amount must be > 0; pass `allowZero` for fields such as "already saved".
 */
export function parseRupees(input: string, opts: { allowZero?: boolean } = {}): ParseResult {
  const raw = input.trim().replace(/^₹\s*/, '')
  if (!raw) return { ok: false, error: 'Enter an amount.' }
  if (!/^[\d,]*(\.\d*)?$/.test(raw) || raw === '.') return { ok: false, error: 'Enter a valid number, for example 250 or 249.50.' }
  const [wholeRaw = '', frac = ''] = raw.split('.')
  if (wholeRaw.includes(',') && !INDIAN_GROUPED.test(wholeRaw)) return { ok: false, error: 'Check the commas: use plain digits (1250000) or Indian grouping (12,50,000).' }
  const whole = wholeRaw.replace(/,/g, '')
  if (!whole && !frac) return { ok: false, error: 'Enter a valid number, for example 250 or 249.50.' }
  if (frac.length > 2) return { ok: false, error: 'Use at most two decimal places.' }
  const paise = Number(whole || '0') * 100 + Number(frac.padEnd(2, '0'))
  if (!Number.isFinite(paise) || paise > MAX_PAISE) return { ok: false, error: 'That amount is too large.' }
  if (paise <= 0 && !opts.allowZero) return { ok: false, error: 'Amount must be greater than zero.' }
  return { ok: true, paise }
}

/** Paise to a plain editable rupee string ("1234.50", "99"). */
export const paiseToInput = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2))

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const INR_WHOLE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 })
/** Display only: "₹1,234.50". Whole-rupee amounts drop the ".00" when `compact` is set. */
export function formatPaise(paise: number, compact = false): string {
  const whole = compact && paise % 100 === 0
  return (whole ? INR_WHOLE : INR).format(paise / 100)
}

/** True for a positive safe integer number of paise (what the repo accepts). */
export const isValidPaise = (n: unknown, allowZero = false): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n <= MAX_PAISE && (allowZero ? n >= 0 : n > 0)
