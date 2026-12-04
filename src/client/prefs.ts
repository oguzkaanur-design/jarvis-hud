import { useEffect, useRef, useState } from 'react'
import { normalizePinnedCommands } from '../shared/commandPins'
import {
  DEFAULT_THEME,
  migrateThemePreference,
  type ThemeId,
} from '../shared/theme'
import { api } from './api'
import { setEditorialStyles } from './editorialStyles'
import { DEFAULT_LOOK, normalizeLook, type LookId } from './look'
import { normalizeNoteSpacing, type NoteSpacing } from './noteSpacing'
import type { SearchLetters } from './search'
import {
  normalizeLayout,
  readLegacyLayout,
  type HudLayout,
} from './jarvis/widgets/layout'

export type { ThemeId } from '../shared/theme'
export type FontFamily = 'serif' | 'sans'
export type FontSize = 'sm' | 'md' | 'lg'
/** Word-like line spacing for the note body; `normal` is the default. */
export type { NoteSpacing } from './noteSpacing'
export type LayoutMode = 'auto' | 'wide'
export type AiProvider = 'auto' | 'gemini' | 'groq'

export type Prefs = {
  theme: ThemeId
  /** Notes shell look: the 2.0 editorial surface or the classic one. */
  look: LookId
  /** One-time theme migration version; absent on pre-migration saves. */
  themeMigration?: number
  fontFamily: FontFamily
  fontSize: FontSize
  /** Line and paragraph spacing of the note body, like Word's line spacing. */
  lineSpacing: NoteSpacing
  layout: LayoutMode
  penOnly: boolean
  /** Darkens the note ink when a page tint would lower contrast. */
  autoContrast: boolean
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
}

export const THEMES: {
  id: ThemeId
  name: string
  tone: 'light' | 'dark'
  color: string
  accent: string
}[] = [
  { id: 'paper', name: 'Kâğıt', tone: 'light', color: '#f1eadf', accent: '#2f5245' },
  { id: 'snow', name: 'Gündüz', tone: 'light', color: '#eef4fb', accent: '#3f7fae' },
  { id: 'rose', name: 'Gül', tone: 'light', color: '#f8eef1', accent: '#a4485f' },
  { id: 'night', name: 'Gece', tone: 'dark', color: '#070a12', accent: '#8fb4ff' },
  { id: 'graphite', name: 'Grafit', tone: 'dark', color: '#1b1a19', accent: '#c9a86a' },
  { id: 'forest', name: 'Orman', tone: 'dark', color: '#111917', accent: '#8fc0a9' },
  { id: 'ocean', name: 'Okyanus', tone: 'dark', color: '#0f1720', accent: '#7eb3d8' },
  { id: 'agent', name: 'Gizli / Ajan', tone: 'dark', color: '#000000', accent: '#2ee6a0' },
]

const DEFAULTS: Prefs = {
  theme: DEFAULT_THEME,
  look: DEFAULT_LOOK,
  fontFamily: 'serif',
  fontSize: 'md',
  lineSpacing: 'normal',
  layout: 'auto',
  penOnly: false,
  autoContrast: true,
  searchLetters: 3,
  pinnedCommands: [],
  aiProvider: 'auto',
  city: 'munich',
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
      look: normalizeLook(stored.look),
      lineSpacing: normalizeNoteSpacing(stored.lineSpacing),
      pinnedCommands: normalizePinnedCommands(stored.pinnedCommands),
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
          window.setTimeout(
            () => window.dispatchEvent(new Event('murekkep:prefs-loaded')),
            0,
          )
          return
        }
        const stored = {
          ...DEFAULTS,
          ...data.prefs,
          look: normalizeLook(data.prefs.look),
          lineSpacing: normalizeNoteSpacing(data.prefs.lineSpacing),
          pinnedCommands: normalizePinnedCommands(data.prefs.pinnedCommands),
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
        const migrated =
          merged.theme !== stored.theme ||
          merged.themeMigration !== stored.themeMigration ||
          hudChanged
        // A migrated server value must be written back. Otherwise remember
        // the server value so the debounced sync does not echo it unchanged.
        synced.current = JSON.stringify(migrated ? stored : merged)
        setPrefs({
          ...merged,
          pinnedCommands: stored.pinnedCommands,
          hud,
        })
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
    root.dataset.look = prefs.look
    // Klasik look never receives the editorial stylesheet: no overrides, no
    // imitation — the shell falls back to the untouched 1.x style.css.
    setEditorialStyles(prefs.look === 'editoryal')
    root.dataset.font = prefs.fontFamily
    root.dataset.size = prefs.fontSize
    root.dataset.spacing = prefs.lineSpacing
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

// The editorial layer is injected before the first paint so that look never
// flashes unstyled; Klasik starts without it and gets bare style.css instead.
if (typeof window !== "undefined") setEditorialStyles(read().look === "editoryal")
