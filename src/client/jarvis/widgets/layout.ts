import { useCallback, useEffect, useRef, useState } from 'react'

export type WidgetPosition = { x: number; y: number }

/** A named set of visible cockpit cards; it never owns positions or sizes. */
export type FocusProfile = {
  id: string
  name: string
  widgets: WidgetId[]
}

/**
 * The cockpit arrangement. It lives in the account (`user_prefs.prefs.hud`)
 * so the laptop and the phone open the same board; the local copy is only a
 * cache for the first paint before the account answers.
 */
export type HudLayout = {
  positions: Record<string, WidgetPosition>
  sizes: Record<string, true>
  enabled: WidgetId[]
  /** User-defined focus views; absent means the starter profiles. */
  focusProfiles?: FocusProfile[]
  /** The selected focus view, or null for the uncustomised default board. */
  activeProfile?: string | null
}

export const WIDGET_IDS = [
  'ai',
  'markets',
  'system',
  'feed',
  'home',
  'pomodoro',
  'folders',
  'mission',
  'calendar',
  'agenda',
  'exit',
  'tasks',
  'status',
  'clocks',
] as const

export type WidgetId = (typeof WIDGET_IDS)[number]

/**
 * The cockpit opens with the six cards the day actually runs on. Everything
 * else is one click away in "Widget ekle", so the board reads as a hierarchy
 * instead of fourteen equal rectangles.
 */
export const DEFAULT_WIDGETS: WidgetId[] = [
  'ai',
  'pomodoro',
  'calendar',
  'agenda',
  'exit',
  'tasks',
]

/** Three useful starting points; every one is editable or removable. */
export const DEFAULT_FOCUS_PROFILES: FocusProfile[] = [
  {
    id: 'focus-work',
    name: 'Çalışma',
    widgets: ['ai', 'pomodoro', 'calendar', 'agenda', 'tasks', 'folders', 'system'],
  },
  {
    id: 'focus-home',
    name: 'Ev',
    widgets: ['home', 'feed', 'calendar', 'agenda', 'exit', 'tasks', 'clocks'],
  },
  {
    id: 'focus-market',
    name: 'Market',
    widgets: ['markets', 'feed', 'calendar', 'agenda', 'tasks', 'status'],
  },
]

/** Board weight: the cards you work in vs the instruments you glance at. */
export const WIDGET_TIERS: Partial<Record<WidgetId, 'primary' | 'ambient'>> = {
  agenda: 'primary',
  exit: 'primary',
  tasks: 'primary',
  pomodoro: 'primary',
  clocks: 'ambient',
  status: 'ambient',
  system: 'ambient',
  markets: 'ambient',
}

export const EMPTY_LAYOUT: HudLayout = {
  positions: {},
  sizes: {},
  enabled: DEFAULT_WIDGETS,
  activeProfile: null,
}

/** Keys written by the pre-sync HUD; read once so no arrangement is lost. */
const LEGACY_LAYOUT_KEY = 'murekkep.hud.widgets.v1'
const LEGACY_SIZE_KEY = 'murekkep.hud.widgets.sizes.v1'
const LEGACY_ENABLED_KEY = 'murekkep.hud.widgets.enabled.v1'
const CACHE_KEY = 'murekkep.hud.layout.v2'

const clamp = (value: number) => Math.max(-2400, Math.min(2400, value))

function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === 'string' && (WIDGET_IDS as readonly string[]).includes(value)
}

function readJson(key: string): unknown {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The layout is a convenience; private mode may refuse storage.
  }
}

function normalizePositions(
  value: unknown,
): Record<string, WidgetPosition> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const next: Record<string, WidgetPosition> = {}
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isWidgetId(id) || !raw || typeof raw !== 'object') continue
    const point = raw as { x?: unknown; y?: unknown }
    if (
      typeof point.x === 'number' &&
      typeof point.y === 'number' &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y)
    ) {
      next[id] = { x: clamp(point.x), y: clamp(point.y) }
    }
  }
  return next
}

function normalizeSizes(value: unknown): Record<string, true> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const next: Record<string, true> = {}
  for (const [id, flag] of Object.entries(value as Record<string, unknown>)) {
    if (flag === true && isWidgetId(id)) next[id] = true
  }
  return next
}

function normalizeEnabled(value: unknown): WidgetId[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<WidgetId>()
  const next: WidgetId[] = []
  for (const item of value) {
    if (isWidgetId(item) && !seen.has(item)) {
      seen.add(item)
      next.push(item)
    }
  }
  return next
}

/** Reads the user's saved views, rejecting malformed or duplicate entries. */
function normalizeProfiles(value: unknown): FocusProfile[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const next: FocusProfile[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as Record<string, unknown>
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const name =
      typeof raw.name === 'string' ? raw.name.trim().slice(0, 28) : ''
    const widgets = normalizeEnabled(raw.widgets)
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || !widgets) continue
    if (seen.has(id)) continue
    seen.add(id)
    next.push({ id, name, widgets })
    if (next.length >= 12) break
  }
  return next
}

/** Accepts a value from the account or the cache; `null` means "not usable". */
export function normalizeLayout(value: unknown): HudLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const enabled = normalizeEnabled(raw.enabled)
  const focusProfiles = normalizeProfiles(raw.focusProfiles)
  const available = focusProfiles ?? DEFAULT_FOCUS_PROFILES
  const activeProfile =
    typeof raw.activeProfile === 'string' &&
    available.some((profile) => profile.id === raw.activeProfile)
      ? raw.activeProfile
      : null
  return {
    positions: normalizePositions(raw.positions),
    sizes: normalizeSizes(raw.sizes),
    enabled: enabled ?? DEFAULT_WIDGETS,
    ...(focusProfiles ? { focusProfiles } : {}),
    activeProfile,
  }
}

/** The starter profiles until the user edits the list for the first time. */
export function profilesFor(
  layout: Pick<HudLayout, 'focusProfiles'>,
): FocusProfile[] {
  return layout.focusProfiles ?? DEFAULT_FOCUS_PROFILES
}

/**
 * A device that used the cockpit before layout sync keeps its arrangement: the
 * three old keys are folded into one layout and uploaded with the next prefs
 * write. `null` when the device never saved anything.
 */
export function readLegacyLayout(): HudLayout | null {
  if (typeof window === 'undefined') return null
  let present = false
  try {
    present = [
      LEGACY_LAYOUT_KEY,
      LEGACY_SIZE_KEY,
      LEGACY_ENABLED_KEY,
    ].some((key) => window.localStorage.getItem(key) !== null)
  } catch {
    return null
  }
  if (!present) return null
  return {
    positions: normalizePositions(readJson(LEGACY_LAYOUT_KEY)),
    sizes: normalizeSizes(readJson(LEGACY_SIZE_KEY)),
    enabled: normalizeEnabled(readJson(LEGACY_ENABLED_KEY)) ?? DEFAULT_WIDGETS,
  }
}

export function readCachedLayout(): HudLayout | null {
  return normalizeLayout(readJson(CACHE_KEY))
}

export function saveCachedLayout(layout: HudLayout) {
  writeJson(CACHE_KEY, layout)
}

/**
 * Keeps the arrangement in sync with the account. Edits apply immediately and
 * go up through `onChange` (the prefs hook debounces the write); a layout that
 * arrives from another device is adopted unless this session already edited.
 */
export function useHudLayout(
  remote: HudLayout | undefined,
  onChange: (next: HudLayout) => void,
): [HudLayout, (updater: (current: HudLayout) => HudLayout) => void] {
  const [layout, setLayout] = useState<HudLayout>(
    () => remote ?? readCachedLayout() ?? EMPTY_LAYOUT,
  )
  const current = useRef(layout)
  const onChangeRef = useRef(onChange)
  const dirty = useRef(false)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    if (!remote || dirty.current) return
    const next = normalizeLayout(remote)
    if (!next) return
    if (JSON.stringify(next) === JSON.stringify(current.current)) return
    current.current = next
    setLayout(next)
    saveCachedLayout(next)
  }, [remote])

  const update = useCallback((updater: (current: HudLayout) => HudLayout) => {
    const next = updater(current.current)
    current.current = next
    dirty.current = true
    setLayout(next)
    saveCachedLayout(next)
    onChangeRef.current(next)
  }, [])

  return [layout, update]
}
