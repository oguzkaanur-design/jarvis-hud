import { describe, expect, test } from 'bun:test'
import {
  migrateThemePreference,
  type ThemeId,
} from '../src/shared/theme'

function prefs(theme: ThemeId, themeMigration?: number) {
  return {
    theme,
    ...(themeMigration === undefined ? {} : { themeMigration }),
    city: 'munich',
  }
}

describe('theme preference migration', () => {
  test('moves the old paper default to night once and records the version', () => {
    const migrated = migrateThemePreference(prefs('paper'))
    expect(migrated.theme).toBe('night')
    expect(migrated.themeMigration).toBe(1)
  })

  test('keeps paper after the migration marker exists', () => {
    const migrated = migrateThemePreference(prefs('paper', 1))
    expect(migrated.theme).toBe('paper')
  })

  test('does not change other saved themes and marks them migrated', () => {
    const migrated = migrateThemePreference(prefs('rose'))
    expect(migrated.theme).toBe('rose')
    expect(migrated.themeMigration).toBe(1)
  })

  test('does not migrate a later deliberate paper selection', () => {
    const marked = migrateThemePreference(prefs('rose'))
    expect(migrateThemePreference({ ...marked, theme: 'paper' }).theme).toBe(
      'paper',
    )
  })
})
