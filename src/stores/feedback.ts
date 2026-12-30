import { create } from 'zustand'

export interface Toast { id: number; text: string; tone: 'ok' | 'error' }
export interface ConfirmRequest { title: string; body?: string; confirmLabel: string; danger: boolean; resolve: (ok: boolean) => void }

interface State {
  toasts: Toast[]
  confirmReq?: ConfirmRequest
  dismiss: (id: number) => void
  answer: (ok: boolean) => void
}

let nextId = 1
export const useFeedback = create<State>((set, get) => ({
  toasts: [],
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  answer: (ok) => { const r = get().confirmReq; set({ confirmReq: undefined }); r?.resolve(ok) },
}))

/** Short, non-blocking success/error message. Disappears by itself. */
export function notify(text: string, tone: Toast['tone'] = 'ok'): void {
  const id = nextId++
  useFeedback.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }))
  setTimeout(() => useFeedback.getState().dismiss(id), tone === 'error' ? 6000 : 3200)
}

/** App-styled replacement for window.confirm. Resolves false if another confirmation replaces it. */
export function askConfirm(title: string, opts: { body?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    useFeedback.getState().confirmReq?.resolve(false)
    useFeedback.setState({ confirmReq: { title, body: opts.body, confirmLabel: opts.confirmLabel ?? 'Delete', danger: opts.danger ?? true, resolve } })
  })
}
