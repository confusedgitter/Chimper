import { CloudOff } from 'lucide-react'

/** Placeholder until the sync engine lands (batch 2). Local-only for now. */
export function SyncBadge() {
  return (
    <div className="mb-1 flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-ink-faint">
      <CloudOff size={14} /> Local only · sync not set up
    </div>
  )
}
