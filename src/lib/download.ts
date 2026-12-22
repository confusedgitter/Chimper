import type { LocalExport } from '../db/backup'

export function downloadJson(data: LocalExport, name = `chimper-backup-${new Date().toISOString().slice(0, 10)}.json`) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
