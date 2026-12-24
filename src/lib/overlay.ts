import { useEffect, useState, type CSSProperties } from 'react'

/** Marks the element that scrolls the app (see Shell). Locked while any dialog or sheet is open. */
export const SCROLL_ROOT_ATTR = 'data-scroll-root'

let locks = 0
let restore: (() => void) | null = null

/** Reference-counted, so nested or overlapping dialogs release it only when the last one closes. */
function acquire() {
  if (locks++ > 0) return
  const root = document.querySelector<HTMLElement>(`[${SCROLL_ROOT_ATTR}]`)
  if (!root) { restore = null; return }
  const prev = { overflowY: root.style.overflowY, paddingRight: root.style.paddingRight }
  const bar = root.offsetWidth - root.clientWidth // classic scrollbar width (0 on phones); keep the content from shifting
  root.style.overflowY = 'hidden'
  if (bar > 0) root.style.paddingRight = `${bar}px`
  restore = () => { root.style.overflowY = prev.overflowY; root.style.paddingRight = prev.paddingRight }
}
function release() {
  if (locks === 0 || --locks > 0) return
  restore?.()
  restore = null
}

/** Stops the page behind an open dialog or sheet from scrolling. Cleans up on close and on unmount. */
export function useScrollLock() {
  useEffect(() => { acquire(); return release }, [])
}

/**
 * While an on-screen keyboard covers part of the layout viewport (iOS Safari and recent Android Chrome shrink only the
 * *visual* viewport), returns a box that fits the visible area so a bottom-aligned sheet stays above the keyboard.
 * Returns undefined otherwise, leaving the plain `inset-0` overlay untouched.
 */
export function useVisibleViewportBox(): CSSProperties | undefined {
  const [box, setBox] = useState<CSSProperties>()
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      const covered = window.innerHeight - vv.height
      setBox(covered > 100 ? { top: vv.offsetTop, height: vv.height, bottom: 'auto' } : undefined)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update) }
  }, [])
  return box
}
