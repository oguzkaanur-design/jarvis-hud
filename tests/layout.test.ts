import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_FOCUS_PROFILES,
  normalizeLayout,
  profilesFor,
} from '../src/client/jarvis/widgets/layout'

const base = {
  positions: {},
  sizes: {},
  enabled: ['ai'],
}

describe('HUD focus profiles', () => {
  test('the starter profiles are used until the list is customised', () => {
    const layout = normalizeLayout(base)
    expect(layout?.focusProfiles).toBeUndefined()
    expect(profilesFor(layout!).map((profile) => profile.name)).toEqual([
      'Çalışma',
      'Ev',
      'Market',
    ])
    expect(profilesFor(layout!)).toEqual(DEFAULT_FOCUS_PROFILES)
  })

  test('saved profiles and their selected id survive a reload', () => {
    const layout = normalizeLayout({
      ...base,
      focusProfiles: [
        {
          id: 'focus-trip',
          name: '  Seyahat  ',
          widgets: ['calendar', 'tasks', 'clocks'],
        },
      ],
      activeProfile: 'focus-trip',
    })
    expect(layout?.focusProfiles).toEqual([
      {
        id: 'focus-trip',
        name: 'Seyahat',
        widgets: ['calendar', 'tasks', 'clocks'],
      },
    ])
    expect(layout?.activeProfile).toBe('focus-trip')
  })

  test('bad widgets, duplicate ids and unknown active profiles are ignored', () => {
    const layout = normalizeLayout({
      ...base,
      focusProfiles: [
        { id: 'focus-a', name: 'A', widgets: ['ai', 'not-a-widget'] },
        { id: 'focus-a', name: 'Tekrar', widgets: ['tasks'] },
        { id: 'bad id', name: 'B', widgets: ['tasks'] },
        { id: 'focus-c', name: '   ', widgets: ['tasks'] },
        { id: 'focus-d', name: 'D', widgets: 'tasks' },
      ],
      activeProfile: 'focus-missing',
    })
    expect(layout?.focusProfiles).toEqual([
      { id: 'focus-a', name: 'A', widgets: ['ai'] },
    ])
    expect(layout?.activeProfile).toBeNull()
  })

  test('deleting every saved profile stays deleted instead of restoring defaults', () => {
    const layout = normalizeLayout({
      ...base,
      focusProfiles: [],
      activeProfile: null,
    })
    expect(layout?.focusProfiles).toEqual([])
    expect(profilesFor(layout!)).toEqual([])
  })
})
