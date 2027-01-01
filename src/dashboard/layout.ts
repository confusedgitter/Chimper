import type { LayoutItem } from 'react-grid-layout'
import { MODULES, widgetKey, type ModuleId, type WidgetDef } from '../modules/registry'
import type { AppSettings, Mode } from '../stores/settings'

export const GRID = {
  desktop: { cols: 12, rowHeight: 84, margin: [16, 16] as [number, number] },
  mobile: { cols: 2, rowHeight: 84, margin: [12, 12] as [number, number] },
}

export interface VisibleWidget { key: string; moduleId: ModuleId; def: WidgetDef }

const requiredFeature: Record<string,string> = { 'fitness:water':'water', 'fitness:workout':'workouts', 'sleep:trend':'history', 'supplements:routine':'routines', 'journal:mood':'mood', 'journal:prompt':'entries', 'reading:goal':'goals', 'travel:packing':'packing' }
export function visibleWidgets(s: AppSettings): VisibleWidget[] {
  return MODULES.filter((m) => m.ready && s.modules[m.id].enabled).flatMap((m) =>
    m.widgets.filter((w) => s.modules[m.id].widgets[w.id] && s.modules[m.id].features[requiredFeature[widgetKey(m.id,w.id)]] !== false).map((def) => ({ key: widgetKey(m.id, def.id), moduleId: m.id, def })),
  )
}

export const minRows = (d: WidgetDef) => d.minH ?? 2

const defaultSize = (d: WidgetDef, mode: Mode) =>
  mode === 'desktop' ? { w: d.w, h: d.h, minW: 2, minH: minRows(d) } : { w: d.w >= 5 ? 2 : 1, h: Math.max(2, d.h), minW: 1, minH: minRows(d) }

/** Stored positions win (heights only grow, to the widget's `minH`); widgets without one are flowed in after the existing ones. Hidden widgets keep their stored spot. */
export function resolveLayout(stored: LayoutItem[], visible: VisibleWidget[], mode: Mode): LayoutItem[] {
  const cols = GRID[mode].cols
  const byId = new Map(stored.map((i) => [i.i, i]))
  const out: LayoutItem[] = []
  const fresh: VisibleWidget[] = []
  for (const v of visible) {
    const s = byId.get(v.key)
    if (s) {
      const { minW, minH } = defaultSize(v.def, mode)
      // Resizing already stops at minH, so a saved height below it came from an older, smaller default: lift it to fit the content.
      out.push({ ...s, w: Math.min(s.w, cols), h: Math.max(s.h, minH), minW, minH })
    } else fresh.push(v)
  }
  let x = 0, y = out.reduce((m, i) => Math.max(m, i.y + i.h), 0), rowH = 0
  for (const v of fresh) {
    const sz = defaultSize(v.def, mode)
    if (x + sz.w > cols) { x = 0; y += rowH; rowH = 0 }
    out.push({ i: v.key, x, y, ...sz })
    x += sz.w; rowH = Math.max(rowH, sz.h)
  }
  return out
}

/** Merge edited visible items back over everything stored so hidden widgets keep their positions. */
export const mergeLayout = (stored: LayoutItem[], edited: readonly LayoutItem[]): LayoutItem[] => {
  const ids = new Set(edited.map((i) => i.i))
  return [...stored.filter((i) => !ids.has(i.i)), ...edited.map((i) => ({ ...i }))]
}
