import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { Button, Sheet } from '../design/ui'
import { useFeedback } from '../stores/feedback'

/** Renders toasts and the confirmation dialog. Mounted once in the Shell. */
export function FeedbackHost() {
  const toasts = useFeedback((s) => s.toasts)
  const req = useFeedback((s) => s.confirmReq)
  const answer = useFeedback((s) => s.answer)
  return (
    <>
      <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-[70] flex flex-col items-center gap-2 px-4 md:bottom-6">
        {toasts.map((t) => (
          <div key={t.id} className="glass anim-pop pointer-events-auto flex max-w-sm items-center gap-2 rounded-2xl bg-[#2a1230]/90 px-4 py-2.5 text-sm shadow-xl">
            {t.tone === 'ok' ? <CheckCircle2 size={16} className="shrink-0 text-emerald-300" aria-hidden /> : <AlertCircle size={16} className="shrink-0 text-rose-300" aria-hidden />}
            <span className="[overflow-wrap:anywhere]">{t.text}</span>
          </div>
        ))}
      </div>
      {req && (
        <Sheet title={req.title} onClose={() => answer(false)} z="z-[60]">
          {req.body && <p className="mb-4 text-sm text-ink-dim">{req.body}</p>}
          <div className="flex justify-end gap-2">
            <Button onClick={() => answer(false)}>Cancel</Button>
            <Button variant="primary" autoFocus className={req.danger ? '!from-rose-400 !to-rose-500 !text-white' : ''} onClick={() => answer(true)}>{req.confirmLabel}</Button>
          </div>
        </Sheet>
      )}
    </>
  )
}
