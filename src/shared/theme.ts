export type ThemeId =
  | 'paper'
  | 'snow'
  | 'rose'
  | 'night'
  | 'graphite'
  | 'forest'
  | 'ocean'
  | 'agent'

type ThemePreference = {
  theme: ThemeId
  /** One-time theme migration version; absent on pre-migration saves. */
  themeMigration?: number
}

const THEME_MIGRATION = 1

/**
 * The first launch after Night became the default upgrades prefs that still
 * carry the old untouched `paper` default. The marker is written even when the
 * theme does not change, so a later deliberate Kâğıt selection is preserved.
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
    theme: prefs.theme === 'paper' ? 'night' : prefs.theme,
    themeMigration: THEME_MIGRATION,
  } as T
}
