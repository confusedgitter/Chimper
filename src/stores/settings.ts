import { create } from 'zustand'
import type { LayoutItem } from 'react-grid-layout'
import { MODULES, MODULE_MAP, type ModuleId } from '../modules/registry'
import { loadSetting, requestPersistentStorage, saveSetting } from '../db/settingsRepo'

export type Mode = 'desktop' | 'mobile'
export type Accent = 'rose' | 'orchid' | 'fuchsia' | 'coral'
export const ACCENTS: Record<Accent, { label: string; swatch: string }> = {
  rose: { label: 'Rose', swatch: '#f472b6' },
  orchid: { label: 'Orchid', swatch: '#a78bfa' },
  fuchsia: { label: 'Fuchsia', swatch: '#e879f9' },
  coral: { label: 'Coral', swatch: '#fb7185' },
}

export interface ModuleSettings {
  enabled: boolean
  navVisible: boolean
  features: Record<string, boolean>
  widgets: Record<string, boolean>
}
export interface AppSettings { accent: Accent; modules: Record<ModuleId, ModuleSettings> }
type Layouts = Record<Mode, LayoutItem[]>

export const defaultModuleSettings = (id: ModuleId): ModuleSettings => {
  const m = MODULE_MAP[id]
  return {
    enabled: m.ready, // unfinished modules start off; a saved choice always wins (see normalise)
    navVisible: true,
    features: Object.fromEntries(m.features.map((f) => [f.id, f.defaultOn !== false])),
    widgets: Object.fromEntries(m.widgets.map((w) => [w.id, w.defaultOn !== false])),
  }
}
const defaultSettings = (): AppSettings => ({
  accent: 'rose',
  modules: Object.fromEntries(MODULES.map((m) => [m.id, defaultModuleSettings(m.id)])) as Record<ModuleId, ModuleSettings>,
})

/** Fills in anything missing (new modules/features/widgets added in later versions) without dropping saved choices. */
function normalise(saved?: Partial<AppSettings>): AppSettings {
  const base = defaultSettings()
  if (!saved) return base
  if (saved.accent && saved.accent in ACCENTS) base.accent = saved.accent
  for (const m of MODULES) {
    const s = saved.modules?.[m.id]
    if (!s) continue
    const d = base.modules[m.id]
    base.modules[m.id] = {
      enabled: s.enabled ?? d.enabled,
      navVisible: s.navVisible ?? d.navVisible,
      features: { ...d.features, ...s.features },
      widgets: { ...d.widgets, ...s.widgets },
    }
  }
  return base
}

const WELCOMED_KEY = 'chimper:welcomed'
const readFlag = (k: string) => { try { return localStorage.getItem(k) === '1' } catch { return true } }
export const writeFlag = (k: string) => { try { localStorage.setItem(k, '1') } catch { /* private mode: the welcome simply shows again */ } }

interface State {
  ready: boolean
  /** True on a first launch (no saved settings, welcome not yet seen on this device). Device-local; never synced. */
  showWelcome: boolean
  finishWelcome: () => void
  settings: AppSettings
  layouts: Layouts
  hydrate: () => Promise<void>
  setAccent: (a: Accent) => void
  patchModule: (id: ModuleId, patch: Partial<Pick<ModuleSettings, 'enabled' | 'navVisible'>>) => void
  setFeature: (id: ModuleId, feature: string, on: boolean) => void
  setWidget: (id: ModuleId, widget: string, on: boolean) => void
  resetModule: (id: ModuleId) => void
  setLayout: (mode: Mode, items: LayoutItem[]) => void
  resetLayout: (mode: Mode | 'both') => void
}

export const useSettings = create<State>((set, get) => {
  const saveSettings = () => void saveSetting('app', get().settings)
  const update = (fn: (s: AppSettings) => AppSettings) => { set({ settings: fn(get().settings) }); saveSettings() }
  const patch = (id: ModuleId, fn: (m: ModuleSettings) => ModuleSettings) =>
    update((s) => ({ ...s, modules: { ...s.modules, [id]: fn(s.modules[id]) } }))

  return {
    ready: false,
    showWelcome: false,
    finishWelcome: () => { writeFlag(WELCOMED_KEY); set({ showWelcome: false }) },
    settings: defaultSettings(),
    layouts: { desktop: [], mobile: [] },
    hydrate: async () => {
      const [saved, desktop, mobile] = await Promise.all([
        loadSetting<AppSettings>('app'), loadSetting<LayoutItem[]>('layout:desktop'), loadSetting<LayoutItem[]>('layout:mobile'),
      ])
      // Anyone who already has saved settings is not new; remember that so the welcome never appears for them.
      if (saved) writeFlag(WELCOMED_KEY)
      set({ settings: normalise(saved), layouts: { desktop: desktop ?? [], mobile: mobile ?? [] }, ready: true, showWelcome: !saved && !readFlag(WELCOMED_KEY) })
      void requestPersistentStorage()
    },
    setAccent: (accent) => update((s) => ({ ...s, accent })),
    patchModule: (id, p) => patch(id, (m) => ({ ...m, ...p })),
    setFeature: (id, feature, on) => patch(id, (m) => ({ ...m, features: { ...m.features, [feature]: on } })),
    setWidget: (id, widget, on) => patch(id, (m) => ({ ...m, widgets: { ...m.widgets, [widget]: on } })),
    // Resets settings only. Module data is never touched.
    resetModule: (id) => patch(id, () => defaultModuleSettings(id)),
    setLayout: (mode, items) => { set({ layouts: { ...get().layouts, [mode]: items } }); void saveSetting(`layout:${mode}`, items) },
    resetLayout: (mode) => {
      const modes: Mode[] = mode === 'both' ? ['desktop', 'mobile'] : [mode]
      const layouts = { ...get().layouts }
      for (const m of modes) { layouts[m] = []; void saveSetting(`layout:${m}`, []) }
      set({ layouts })
    },
  }
})
