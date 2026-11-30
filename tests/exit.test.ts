import { describe, expect, test } from 'bun:test'
import type { Note } from '../src/shared/types'
import {
  EXIT_TAG,
  EXIT_TITLE,
  exitDayReset,
  exitTasks,
  findExitNote,
} from '../src/client/jarvis/exit'

function note(input: Partial<Note> & { id: string }): Note {
  return {
    title: '',
    body: '',
    tags: [],
    folder: '',
    color: 'none',
    ink: [],
    template: 'blank',
    pageColor: 'default',
    pinned: false,
    archived: false,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    rev: 1,
    ...input,
  }
}

describe('exit checklist note', () => {
  test('finds the note by tag before falling back to its title', () => {
    const tagged = note({
      id: 'tagged',
      title: 'Yolculuk',
      tags: [EXIT_TAG],
    })
    const titled = note({ id: 'titled', title: EXIT_TITLE })
    expect(findExitNote([titled, tagged])).toBe(tagged)
    expect(findExitNote([titled])).toBe(titled)
    expect(findExitNote([])).toBeNull()
  })

  test('ignores trashed notes and reads only real checklist items', () => {
    const trashed = note({
      id: 'trashed',
      title: EXIT_TITLE,
      tags: [EXIT_TAG],
      deleted: true,
    })
    const live = note({
      id: 'live',
      title: EXIT_TITLE,
      body: '- [ ] anahtar\n- [ ] \n- [x] cüzdan',
    })
    expect(findExitNote([trashed, live])).toBe(live)
    expect(exitTasks(live).map((task) => task.text)).toEqual([
      'anahtar',
      'cüzdan',
    ])
  })

  test('a missing exitDay records the day without clearing existing checks', () => {
    const body = '- [x] anahtar\n- [ ] cüzdan'

    expect(exitDayReset('2026-11-30', undefined, body)).toEqual({
      day: '2026-11-30',
      body: null,
    })
    expect(exitDayReset('2026-11-30', '2026-11-29', body)).toEqual({
      day: '2026-11-30',
      body: '- [ ] anahtar\n- [ ] cüzdan',
    })
    expect(exitDayReset('2026-11-30', '2026-11-30', body)).toBeNull()
  })
})
