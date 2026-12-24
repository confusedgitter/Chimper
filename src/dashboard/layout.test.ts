import { describe, expect, it } from 'vitest'
import { MODULE_MAP, widgetKey } from '../modules/registry'
import { resolveLayout, type VisibleWidget } from './layout'

const vw = (moduleId: 'planner' | 'habits', id: string): VisibleWidget => {
  const def = MODULE_MAP[moduleId].widgets.find((w) => w.id === id)!
  return { key: widgetKey(moduleId, id), moduleId, def }
}
const summary = vw('planner', 'summary')
const habits = vw('habits', 'streaks')

describe('resolveLayout heights', () => {
  it('lifts a saved height that is below the widget content minimum', () => {
    for (const mode of ['desktop', 'mobile'] as const) {
      const [item] = resolveLayout([{ i: summary.key, x: 0, y: 0, w: 1, h: 2 }], [summary], mode)
      expect(item.h).toBe(summary.def.minH)
      expect(item.minH).toBe(summary.def.minH)
    }
  })
  it('keeps customised sizes and positions that already fit', () => {
    const stored = [{ i: summary.key, x: 3, y: 5, w: 1, h: 6 }, { i: habits.key, x: 1, y: 2, w: 1, h: 2 }]
    const out = resolveLayout(stored, [summary, habits], 'mobile')
    expect(out.find((i) => i.i === summary.key)).toMatchObject({ x: 3, y: 5, h: 6 })
    expect(out.find((i) => i.i === habits.key)).toMatchObject({ x: 1, y: 2, h: 2 })
  })
  it('does not touch the stored array and uses the registry default for new widgets', () => {
    const stored = [{ i: summary.key, x: 0, y: 0, w: 1, h: 2 }]
    resolveLayout(stored, [summary], 'mobile')
    expect(stored[0].h).toBe(2)
    expect(resolveLayout([], [summary], 'desktop')[0].h).toBe(summary.def.h)
  })
})
