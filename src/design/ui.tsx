import { useEffect, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { useScrollLock, useVisibleViewportBox } from '../lib/overlay'

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

export function Glass({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('glass rounded-3xl', className)} {...p} />
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-[""] disabled:opacity-40',
        checked ? 'bg-gradient-to-r from-accent to-accent-2' : 'bg-white/15')}
    >
      <span className={cx('absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')} />
    </button>
  )
}

export function Button({ variant = 'ghost', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost'; size?: 'md' | 'sm' }) {
  return (
    <button
      className={cx('inline-flex items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition active:scale-95',
        size === 'sm' ? 'min-h-11 md:min-h-9' : 'min-h-11 md:min-h-10',
        variant === 'primary' ? 'glow bg-gradient-to-r from-accent to-accent-2 font-semibold text-[#1a0b1f] hover:brightness-110' : 'border border-white/10 bg-white/8 text-ink hover:bg-white/14 disabled:opacity-50',
        className)}
      {...p}
    />
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display truncate text-[1.75rem] font-medium md:text-4xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-ink-dim">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </header>
  )
}

/** 16px below `md` stops iOS Safari zooming the page when a field is focused. */
export const fieldCls = 'min-h-11 md:min-h-10 w-full rounded-xl border border-white/12 bg-white/8 px-3 text-base md:text-sm text-ink placeholder:text-ink-faint outline-none focus:border-accent'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-xs text-ink-dim"><span className="mb-1 block">{label}</span>{children}</label>
}

/** Open dialogs, topmost last, so Escape closes only the one on top. */
const openSheets: symbol[] = []

/** Bottom sheet on phones, centred dialog on larger screens. Locks page scroll, stays above the on-screen keyboard, closes on Escape. */
export function Sheet({ title, onClose, children, z = 'z-50' }: { title: string; onClose: () => void; children: ReactNode; z?: string }) {
  useScrollLock()
  const box = useVisibleViewportBox()
  const dialog = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const id = Symbol('sheet')
    openSheets.push(id)
    const opener = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && openSheets[openSheets.length - 1] === id) { e.stopPropagation(); close.current() } }
    document.addEventListener('keydown', onKey)
    // Move focus into the dialog unless a field inside already took it (autoFocus).
    if (dialog.current && !dialog.current.contains(document.activeElement)) dialog.current.focus({ preventScroll: true })
    return () => { document.removeEventListener('keydown', onKey); openSheets.splice(openSheets.indexOf(id), 1); if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [])
  return (
    <div style={box} className={cx('anim-fade fixed inset-0 flex items-end justify-center overscroll-contain bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4', z)} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="glass anim-pop pb-safe max-h-[92%] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-[#2a1230] p-5 outline-none sm:max-w-lg sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-display min-w-0 text-xl [overflow-wrap:anywhere]">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-ink-dim transition hover:bg-white/18 hover:text-ink md:size-9"><X size={16} aria-hidden /></button></div>
        {children}
      </div>
    </div>
  )
}

/** Friendly empty state: what this is, why it is empty, and the next step. */
export function EmptyState({ icon: Icon, title, hint, action, compact }: { icon?: LucideIcon; title: string; hint?: string; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('flex flex-col items-center justify-center text-center', compact ? 'my-auto gap-1 py-2' : 'gap-2 px-4 py-10')}>
      {Icon && <span className={cx('mb-1 grid place-items-center rounded-2xl bg-gradient-to-br from-accent/25 to-accent-2/20 text-accent', compact ? 'size-9' : 'size-14')}><Icon size={compact ? 18 : 26} aria-hidden /></span>}
      <p className={cx('font-medium', compact ? 'text-sm' : 'text-base')}>{title}</p>
      {hint && <p className={cx('max-w-xs text-ink-dim', compact ? 'text-xs' : 'text-sm')}>{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

/** Placeholder block while data loads. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('skeleton h-4', className)} />
}

export function Progress({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(1, value))
  return <div className={cx('h-2 shrink-0 overflow-hidden rounded-full bg-white/10', className)} role="progressbar" aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100}>
    <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-all" style={{ width: `${v * 100}%` }} /></div>
}

export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; badge?: number }[] }) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-2xl bg-white/6 p-1">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)} aria-pressed={value === o.id}
          className={cx('min-h-11 min-w-11 md:min-h-9 md:min-w-0 flex-1 rounded-xl px-3 text-sm whitespace-nowrap transition', value === o.id ? 'bg-white/15 font-medium text-ink' : 'text-ink-dim')}>
          {o.label}{!!o.badge && <span className="ml-1.5 rounded-full bg-accent/80 px-1.5 text-xs text-[#1a0b1f]">{o.badge}</span>}
        </button>
      ))}
    </div>
  )
}

export function Check({ done, onChange, label }: { done: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="checkbox" aria-checked={done} aria-label={label} onClick={() => onChange(!done)}
      className={cx('relative grid size-7 shrink-0 place-items-center rounded-full border-2 transition before:absolute before:-inset-2.5 before:content-[""] active:scale-90', done ? 'border-transparent bg-gradient-to-br from-accent to-accent-2 text-[#1a0b1f]' : 'border-white/30')}>
      {done && <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m3 8.5 3.2 3L13 4.5" /></svg>}
    </button>
  )
}
