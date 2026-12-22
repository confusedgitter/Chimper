/** Tiny bus so repos can signal local writes without importing the sync engine. */
type Fn = () => void
const subs = new Set<Fn>()
export const onLocalChange = (fn: Fn) => { subs.add(fn); return () => { subs.delete(fn) } }
export const emitLocalChange = () => subs.forEach((f) => f())
