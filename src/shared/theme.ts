export type ThemeId =
  | 'paper'
  | 'snow'
  | 'rose'
  | 'night'
  | 'graphite'
  | 'forest'
  | 'ocean'
  | 'agent'

/** Warm paper is the product default; a saved theme always wins. */
export const DEFAULT_THEME: ThemeId = 'paper'

type ThemePreference = {
  theme: ThemeId
  /** One-time theme migration version; absent on pre-migration saves. */
  themeMigration?: number
}

const THEME_MIGRATION = 2

/**
 * Version 1 upgraded the old untouched `paper` default to Night. Kâğıt is the
 * default again, but a saved theme is never rewritten on this pass: existing
 * Night users keep their choice, while new and still-unmarked prefs stay warm.
 * The marker is written even when the theme does not change, so later choices
 * are preserved forever.
 */
export function migrateThemePreference<T extends ThemePreference>(
  prefs: T,
): T {
  if (
    typeof prefs.themeMigration === 'number' &&
    prefs.themeMigration >= THEME_MIGRATION
  ) {
    return prefs
  }
  return {
    ...prefs,
    themeMigration: THEME_MIGRATION,
  } as T
}
