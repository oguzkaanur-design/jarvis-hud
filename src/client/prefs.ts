import { useEffect, useRef, useState } from 'react'
import { normalizePinnedCommands } from '../shared/commandPins'
import { migrateThemePreference, type ThemeId } from '../shared/theme'
import { api } from './api'
import {
  normalizeKorbItems,
  normalizeKorbSnapshot,
  normalizeKorbTombstones,
  type KorbItem,
  type KorbSnapshot,
  type KorbTombstones,
} from './korb'
import type { SearchLetters } from './search'
import {
  normalizeLayout,
  readLegacyLayout,
  type HudLayout,
} from './jarvis/widgets/layout'

export type { ThemeId } from '../shared/theme'
export type FontFamily = 'serif' | 'sans'
export type FontSize = 'sm' | 'md' | 'lg'
export type LayoutMode = 'auto' | 'wide'
export type AiProvider = 'auto' | 'gemini' | 'groq'

export type Prefs = {
  theme: ThemeId
  /** One-time theme migration version; absent on pre-migration saves. */
  themeMigration?: number
  fontFamily: FontFamily
  fontSize: FontSize
  layout: LayoutMode
  penOnly: boolean
  /** Darkens the note ink when a page tint would lower contrast. */
  autoContrast: boolean
  /** A+ / A−: the current inline text size, 0.5–4. */
  noteScale: number
  /** Near-word threshold: how many letters a similar word must share. */
  searchLetters: SearchLetters
  /** Command palette ids the user wants at the top, in their chosen order. */
  pinnedCommands: string[]
  /** `auto` tries Gemini first, then Groq when it is congested. */
  aiProvider: AiProvider
  /** HUD city id from `cities.ts`: drives weather, clock and calendar. */
  city: string
  /** Cockpit arrangement (positions, sizes, visible cards); synced. */
  hud?: HudLayout
  /** Day key of the current "Evden çıkış" check state, in the HUD city's zone. */
  exitDay?: string
  /** Browser/standalone fallback for Korb's shopping list; synced with prefs. */
  korbItems: KorbItem[]
  /** Native Korb read model, mirrored into the account for the desktop. */
  korbSnapshot?: KorbSnapshot
  /** Deleted Korb item ids; keeps a phone deletion from resurrecting a row. */
  korbDeleted: KorbTombstones
}

export const THEMES: {
  id: ThemeId
  name: string
  tone: 'light' | 'dark'
  color: string
  accent: string
}[] = [
  { id: 'night', name: 'Gece', tone: 'dark', color: '#070a12', accent: '#8fb4ff' },
  { id: 'snow', name: 'Gündüz', tone: 'light', color: '#eef4fb', accent: '#3f7fae' },
  { id: 'agent', name: 'Gizli / Ajan', tone: 'dark', color: '#000000', accent: '#2ee6a0' },
  { id: 'paper', name: 'Kâğıt', tone: 'light', color: '#f2eee6', accent: '#2f5d50' },
  { id: 'rose', name: 'Gül', tone: 'light', color: '#f8eef1', accent: '#a4485f' },
  { id: 'graphite', name: 'Grafit', tone: 'dark', color: '#1b1a19', accent: '#c9a86a' },
  { id: 'forest', name: 'Orman', tone: 'dark', color: '#111917', accent: '#8fc0a9' },
  { id: 'ocean', name: 'Okyanus', tone: 'dark', color: '#0f1720', accent: '#7eb3d8' },
]

const DEFAULTS: Prefs = {
  theme: 'night',
  fontFamily: 'serif',
  fontSize: 'md',
  layout: 'auto',
  penOnly: false,
  autoContrast: true,
  noteScale: 1,
  searchLetters: 3,
  pinnedCommands: [],
  aiProvider: 'auto',
  city: 'munich',
  korbItems: [],
  korbDeleted: {},
}
const KEY = 'murekkep.prefs.v1'

function read(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return migrateThemePreference(DEFAULTS)
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return migrateThemePreference(DEFAULTS)
    const stored = parsed as Partial<Prefs>
    return migrateThemePreference({
      ...DEFAULTS,
      ...stored,
      pinnedCommands: normalizePinnedCommands(stored.pinnedCommands),
      korbItems: normalizeKorbItems(stored.korbItems),
      korbSnapshot: normalizeKorbSnapshot(stored.korbSnapshot) ?? undefined,
      korbDeleted: normalizeKorbTombstones(stored.korbDeleted),
      hud: normalizeLayout(stored.hud) ?? undefined,
    })
  } catch {
    return migrateThemePreference(DEFAULTS)
  }
}

/**
 * Reading preferences: theme, comfort and layout. They are cached on the device
 * and, once signed in, follow the account so the phone and the laptop agree.
 */
export function usePrefs(userId?: string | null): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(read)
  /** The first server read must not immediately write its own result back. */
  const synced = useRef('')

  useEffect(() => {
    if (!userId) return
    let live = true
    void api<{ prefs: Partial<Prefs> | null }>('/api/prefs')
      .then((data) => {
        if (!live) return
        if (!data.prefs) {
          // The first read is complete even when the account has no prefs yet;
          // Korb may start syncing instead of waiting forever for this event.
          window.setTimeout(
            () => window.dispatchEvent(new Event('murekkep:prefs-loaded')),
            0,
          )
          return
        }
        const korbItems = normalizeKorbItems(data.prefs.korbItems)
        const korbSnapshot = normalizeKorbSnapshot(data.prefs.korbSnapshot)
        const korbDeleted = normalizeKorbTombstones(data.prefs.korbDeleted)
        const stored = {
          ...DEFAULTS,
          ...data.prefs,
          pinnedCommands: normalizePinnedCommands(data.prefs.pinnedCommands),
          korbItems,
          korbSnapshot: korbSnapshot ?? undefined,
          korbDeleted,
        }
        const merged = migrateThemePreference(stored)
        // A device that arranged the cockpit before layout sync keeps its
        // board: the old local keys are folded in once and then travel with
        // the account, like every other preference.
        const hud =
          normalizeLayout(stored.hud) ?? readLegacyLayout() ?? undefined
        const hudChanged =
          JSON.stringify(hud ?? null) !==
          JSON.stringify(stored.hud ?? null)
        const korbChanged =
          JSON.stringify(korbItems) !==
          JSON.stringify(data.prefs.korbItems ?? [])
        const snapshotChanged =
          JSON.stringify(korbSnapshot) !==
          JSON.stringify(data.prefs.korbSnapshot ?? null)
        const deletedChanged =
          JSON.stringify(korbDeleted) !==
          JSON.stringify(
            data.prefs.korbDeleted && typeof data.prefs.korbDeleted === 'object'
              ? data.prefs.korbDeleted
              : {},
          )
        const migrated =
          merged.theme !== stored.theme ||
          merged.themeMigration !== stored.themeMigration ||
          hudChanged ||
          korbChanged ||
          snapshotChanged ||
          deletedChanged
        // A migrated server value must be written back. Otherwise remember
        // the server value so the debounced sync does not echo it unchanged.
        synced.current = JSON.stringify(migrated ? stored : merged)
        setPrefs({
          ...merged,
          pinnedCommands: stored.pinnedCommands,
          korbItems,
          korbSnapshot: korbSnapshot ?? undefined,
          korbDeleted,
          hud,
        })
        // The native Korb bridge must win over an older account snapshot; the
        // screen retries its read after React has rendered the server list.
        window.setTimeout(
          () => window.dispatchEvent(new Event('murekkep:prefs-loaded')),
          0,
        )
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [userId])

  useEffect(() => {
    if (!userId) return
    const json = JSON.stringify(prefs)
    if (json === synced.current) return
    const timer = window.setTimeout(() => {
      synced.current = json
      void api('/api/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: json,
      }).catch(() => {})
    }, 900)
    return () => window.clearTimeout(timer)
  }, [prefs, userId])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = prefs.theme
    root.dataset.font = prefs.fontFamily
    root.dataset.size = prefs.fontSize
    try {
      window.localStorage.setItem(KEY, JSON.stringify(prefs))
    } catch {
      // Preferences are best effort; storage may be unavailable.
    }
    const theme = THEMES.find((item) => item.id === prefs.theme)
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme?.color ?? '#f2eee6')
  }, [prefs])

  return [prefs, (patch) => setPrefs((current) => ({ ...current, ...patch }))]
}
