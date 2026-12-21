import { useSyncExternalStore } from 'react'

const Q = '(max-width: 767px)'
const subscribe = (cb: () => void) => { const m = matchMedia(Q); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) }
export const useIsMobile = () => useSyncExternalStore(subscribe, () => matchMedia(Q).matches, () => false)
