import { describe, expect, test } from 'bun:test'
import { normalizePinnedCommands } from '../src/shared/commandPins'
import {
  DEFAULT_NOTES_DESIGN,
  NOTES_DESIGNS,
  normalizeNotesDesign,
} from '../src/shared/design'
import {
  DEFAULT_THEME,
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
  test('ships the warm paper direction as the default', () => {
    expect(DEFAULT_THEME).toBe('paper')
  })

  test('keeps the warm paper direction for a fresh install', () => {
    const migrated = migrateThemePreference(prefs('paper'))
    expect(migrated.theme).toBe('paper')
    expect(migrated.themeMigration).toBe(2)
  })

  test('keeps a saved Night choice from the previous migration', () => {
    const migrated = migrateThemePreference(prefs('night', 1))
    expect(migrated.theme).toBe('night')
    expect(migrated.themeMigration).toBe(2)
  })

  test('does not change other saved themes and marks them migrated', () => {
    const migrated = migrateThemePreference(prefs('rose'))
    expect(migrated.theme).toBe('rose')
    expect(migrated.themeMigration).toBe(2)
  })

  test('does not rewrite a later deliberate paper selection', () => {
    const marked = migrateThemePreference(prefs('rose', 1))
    expect(migrateThemePreference({ ...marked, theme: 'paper' }).theme).toBe(
      'paper',
    )
  })
})

describe('notes design preference', () => {
  test('defaults to the existing Classic design', () => {
    expect(DEFAULT_NOTES_DESIGN).toBe('classic')
    expect(normalizeNotesDesign(undefined)).toBe('classic')
  })

  test('keeps the Modern choice exactly', () => {
    expect(normalizeNotesDesign('modern')).toBe('modern')
  })

  test('treats an unknown or malformed save as Classic', () => {
    expect(normalizeNotesDesign(null)).toBe('classic')
    expect(normalizeNotesDesign('Modern')).toBe('classic')
    expect(normalizeNotesDesign('notebook')).toBe('classic')
    expect(normalizeNotesDesign(1)).toBe('classic')
    expect(normalizeNotesDesign({ design: 'modern' })).toBe('classic')
  })

  test('offers exactly the two designs, Classic first', () => {
    expect(NOTES_DESIGNS.map((item) => item.id)).toEqual(['classic', 'modern'])
  })
})

describe('pinned commands', () => {
  test('keeps valid ids once and in the saved order', () => {
    expect(
      normalizePinnedCommands([
        ' settings ',
        'new-note',
        'settings',
        'bad id',
        42,
        null,
      ]),
    ).toEqual(['settings', 'new-note'])
  })

  test('ignores a malformed saved value instead of breaking the palette', () => {
    expect(normalizePinnedCommands(null)).toEqual([])
    expect(normalizePinnedCommands('new-note')).toEqual([])
    expect(normalizePinnedCommands({ 0: 'new-note' })).toEqual([])
  })

  test('caps the list so a corrupt save cannot grow it forever', () => {
    const ids = Array.from({ length: 40 }, (_, index) => `command-${index}`)
    expect(normalizePinnedCommands(ids)).toHaveLength(32)
  })
})
