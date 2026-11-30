import { describe, expect, test } from 'bun:test'
import {
  mergeNativeSnoozes,
  parseNativeSnoozes,
  type NoteReminder,
} from '../src/client/reminders'

const reminder = (id: string, at: number): NoteReminder => ({
  id,
  at,
  title: 'Not',
  body: 'Gövde',
  alarm: false,
})

describe('Android reminder snoozes', () => {
  test('a due reminder takes the snoozed time and keeps its content', () => {
    const list = [reminder('note-a', 1_000)]
    const merged = mergeNativeSnoozes(
      list,
      JSON.stringify([{ id: 'note-a', at: 5_000 }]),
      2_000,
    )
    expect(merged[0]).toEqual({ ...list[0], at: 5_000 })
  })

  test('a future reminder is not overwritten by a stale snooze', () => {
    const list = [reminder('note-a', 9_000)]
    const merged = mergeNativeSnoozes(
      list,
      JSON.stringify([{ id: 'note-a', at: 5_000 }]),
      2_000,
    )
    expect(merged).toBe(list)
  })

  test('unknown, duplicate and malformed hand-offs are ignored', () => {
    const list = [reminder('note-a', 1_000), reminder('note-b', 1_000)]
    const merged = mergeNativeSnoozes(
      list,
      JSON.stringify([
        { id: 'note-a', at: 5_000 },
        { id: 'note-a', at: 6_000 },
        { id: 'unknown', at: 7_000 },
        { id: 'long', at: 'soon' },
      ]),
      2_000,
    )
    expect(merged.map((item) => item.at)).toEqual([6_000, 1_000])
  })

  test('parse rejects a corrupt payload and invalid records', () => {
    expect(parseNativeSnoozes('not json')).toEqual([])
    expect(
      parseNativeSnoozes(
        JSON.stringify([
          { id: 'note-a', at: Number.NaN },
          { id: 'note-b', at: 0 },
          { id: 'note-c', at: 4_000 },
        ]),
      ),
    ).toEqual([{ id: 'note-c', at: 4_000 }])
  })
})
