import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

export function Glass({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('glass rounded-3xl', className)} {...p} />
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-40',
        checked ? 'bg-gradient-to-r from-accent to-accent-2' : 'bg-white/15')}
    >
      <span className={cx('absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')} />
    </button>
  )
}

export function Button({ variant = 'ghost', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' }) {
  return (
    <button
      className={cx('inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition active:scale-95',
        variant === 'primary' ? 'bg-gradient-to-r from-accent to-accent-2 text-[#1a0b1f] shadow-lg' : 'bg-white/10 text-ink hover:bg-white/15',
        className)}
      {...p}
    />
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-semibold tracking-tight md:text-3xl">{title}</h1>
        {subtitle && <p className="text-sm text-ink-dim">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </header>
  )
}

export const fieldCls = 'min-h-10 w-full rounded-xl border border-white/12 bg-white/8 px-3 text-sm text-ink placeholder:text-ink-faint outline-none focus:border-accent'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-xs text-ink-dim"><span className="mb-1 block">{label}</span>{children}</label>
}

/** Bottom sheet on phones, centred dialog on larger screens. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={title} className="glass pb-safe max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[#2a1230] p-5 sm:max-w-lg sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="grid size-9 place-items-center rounded-full bg-white/10 text-ink-dim">✕</button></div>
        {children}
      </div>
    </div>
  )
}

export function Progress({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(1, value))
  return <div className={cx('h-2 overflow-hidden rounded-full bg-white/10', className)} role="progressbar" aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100}>
    <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-all" style={{ width: `${v * 100}%` }} /></div>
}

export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; badge?: number }[] }) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-2xl bg-white/6 p-1">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)} aria-pressed={value === o.id}
          className={cx('min-h-9 flex-1 rounded-xl px-3 text-sm whitespace-nowrap transition', value === o.id ? 'bg-white/15 font-medium text-ink' : 'text-ink-dim')}>
          {o.label}{!!o.badge && <span className="ml-1.5 rounded-full bg-accent/80 px-1.5 text-xs text-[#1a0b1f]">{o.badge}</span>}
        </button>
      ))}
    </div>
  )
}

export function Check({ done, onChange, label }: { done: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="checkbox" aria-checked={done} aria-label={label} onClick={() => onChange(!done)}
      className={cx('grid size-7 shrink-0 place-items-center rounded-full border-2 transition active:scale-90', done ? 'border-transparent bg-gradient-to-br from-accent to-accent-2 text-[#1a0b1f]' : 'border-white/30')}>
      {done && <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m3 8.5 3.2 3L13 4.5" /></svg>}
    </button>
  )
}
