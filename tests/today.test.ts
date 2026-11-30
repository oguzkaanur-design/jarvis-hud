import { describe, expect, test } from 'bun:test'
import type { Note } from '../src/shared/types'
import type { AgendaEvent } from '../src/client/agenda'
import type { TimerSnapshot } from '../src/client/timer'
import {
  TODAY_ITEM_LIMIT,
  TODAY_PRIORITY,
  todayItems,
  topTodayItems,
} from '../src/client/jarvis/today'

const now = new Date(2026, 10, 30, 9, 0, 0).getTime()

function note(input: {
  id?: string
  title?: string
  body: string
  updatedAt?: number
  deleted?: boolean
}): Note {
  return {
    id: input.id ?? 'note-1',
    title: input.title ?? 'Not',
    body: input.body,
    tags: [],
    folder: '',
    color: 'none',
    ink: [],
    template: 'blank',
    pageColor: 'default',
    pinned: false,
    archived: false,
    deleted: input.deleted ?? false,
    createdAt: now - 86_400_000,
    updatedAt: input.updatedAt ?? now,
    rev: 1,
  }
}

function event(input: Partial<AgendaEvent> & { title: string }): AgendaEvent {
  return {
    id: input.id ?? input.title,
    start: input.start ?? '',
    end: input.end ?? '',
    allDay: input.allDay ?? false,
    location: input.location ?? '',
    title: input.title,
  }
}

function timer(overrides: Partial<TimerSnapshot> = {}): TimerSnapshot {
  return {
    minutes: 15,
    remaining: 15 * 60,
    running: false,
    finished: false,
    ringing: false,
    ...overrides,
  }
}

describe('Bugün card priority', () => {
  test('ranks overdue, today, agenda and timer sources deterministically', () => {
    const items = todayItems({
      now,
      notes: [
        note({
          id: 'note-a',
          title: 'İş',
          body: [
            '- [ ] Gecikmiş @2026-11-29',
            '- [ ] Bugün @2026-11-30',
            '- [ ] Tarihsiz',
            '- [ ] Gelecek @2026-12-02',
            '- [x] Bitmiş @2026-11-30',
          ].join('\n'),
          updatedAt: now,
        }),
        note({
          id: 'note-b',
          title: 'Silinmiş',
          body: '- [ ] Görünmemeli @2026-11-29',
          updatedAt: now - 1,
          deleted: true,
        }),
      ],
      events: [
        event({ title: 'Tüm gün etkinlik', allDay: true }),
        event({ title: 'Saatli etkinlik', start: '10:00', end: '10:30' }),
      ],
      timer: timer({ running: true, remaining: 12 * 60 }),
    })

    expect(items.map((item) => item.kind)).toEqual([
      'task',
      'task',
      'agenda',
      'agenda',
      'timer',
      'task',
    ])
    expect(items.map((item) => item.priority)).toEqual([
      TODAY_PRIORITY.taskOverdue,
      TODAY_PRIORITY.taskToday,
      TODAY_PRIORITY.agendaAllDay,
      TODAY_PRIORITY.agendaTimed,
      TODAY_PRIORITY.timerRunning,
      TODAY_PRIORITY.taskUndated,
    ])
    expect(
      items
        .filter((item) => item.kind === 'task')
        .map((item) => item.title),
    ).toEqual(['Gecikmiş', 'Bugün', 'Tarihsiz'])
  })

  test('shows no more than three items and hides later tasks', () => {
    const items = topTodayItems({
      now,
      notes: [
        note({
          body: [
            '- [ ] Bir @2026-11-29',
            '- [ ] İki @2026-11-30',
            '- [ ] Üç @2026-11-30',
            '- [ ] Dört @2026-11-30',
          ].join('\n'),
        }),
      ],
      events: [],
      timer: timer(),
    })

    expect(items).toHaveLength(TODAY_ITEM_LIMIT)
    expect(todayItems({
      now,
      notes: [note({ body: '- [ ] Gelecek @2026-12-01' })],
      events: [],
      timer: timer(),
    })).toEqual([])
  })

  test('a finished timer is the first item', () => {
    const items = todayItems({
      now,
      notes: [note({ body: '- [ ] Gecikmiş @2026-11-01' })],
      events: [event({ title: 'Etkinlik', start: '09:00' })],
      timer: timer({ finished: true, remaining: 0 }),
    })

    expect(items[0]).toMatchObject({
      kind: 'timer',
      priority: TODAY_PRIORITY.timerDone,
    })
  })

  test('a fresh idle timer does not occupy a priority slot', () => {
    expect(
      todayItems({ now, notes: [], events: [], timer: timer() }),
    ).toEqual([])
  })

  test('undated tasks use updatedAt and title tie-breaks deterministically', () => {
    const titles = (notes: Note[]) =>
      todayItems({ now, notes, events: [], timer: timer() }).flatMap((item) =>
        item.kind === 'task' ? [item.title] : [],
      )

    const byUpdatedAt = [
      note({ id: 'note-old', title: 'Alfa', body: '- [ ] Eski', updatedAt: 1 }),
      note({ id: 'note-new', title: 'Beta', body: '- [ ] Yeni', updatedAt: 2 }),
    ]
    expect(titles(byUpdatedAt)).toEqual(['Yeni', 'Eski'])
    expect(titles([...byUpdatedAt].reverse())).toEqual(['Yeni', 'Eski'])

    const byTitle = [
      note({ id: 'note-b', title: 'Beta', body: '- [ ] Beta görevi', updatedAt: 3 }),
      note({ id: 'note-a', title: 'Alfa', body: '- [ ] Alfa görevi', updatedAt: 3 }),
    ]
    expect(titles(byTitle)).toEqual(['Alfa görevi', 'Beta görevi'])
    expect(titles([...byTitle].reverse())).toEqual([
      'Alfa görevi',
      'Beta görevi',
    ])
  })

  test('same-ranked tasks keep a stable order', () => {
    const first = todayItems({
      now,
      notes: [
        note({ id: 'b', title: 'B', body: '- [ ] İki @2026-11-30', updatedAt: 2 }),
        note({ id: 'a', title: 'A', body: '- [ ] Bir @2026-11-30', updatedAt: 1 }),
      ],
      events: [],
      timer: timer(),
    })
    const second = todayItems({
      now,
      notes: [
        note({ id: 'b', title: 'B', body: '- [ ] İki @2026-11-30', updatedAt: 2 }),
        note({ id: 'a', title: 'A', body: '- [ ] Bir @2026-11-30', updatedAt: 1 }),
      ],
      events: [],
      timer: timer(),
    })

    expect(first.map((item) => item.kind === 'task' && item.noteId)).toEqual([
      'b',
      'a',
    ])
    expect(second.map((item) => item.id)).toEqual(first.map((item) => item.id))
  })
})
