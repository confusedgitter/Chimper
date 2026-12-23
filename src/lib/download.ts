import type { LocalExport } from '../db/backup'

export const backupFileName = () => `chimper-backup-${new Date().toISOString().slice(0, 10)}.json`

export function downloadJson(data: LocalExport, name = backupFileName()) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Prefers the OS share sheet (reliable on iPhone, where blob downloads from a home-screen app can be flaky) and falls back to a
 * download. 'cancelled' means the user dismissed the share sheet, so nothing was saved.
 */
export async function shareOrDownload(data: LocalExport, name = backupFileName()): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    const file = new File([JSON.stringify(data, null, 2)], name, { type: 'application/json' })
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Chimper backup' })
      return 'shared'
    }
  } catch (e) {
    if ((e as { name?: string }).name === 'AbortError') return 'cancelled'
    // any other share failure: fall through to a plain download
  }
  downloadJson(data, name)
  return 'downloaded'
}
