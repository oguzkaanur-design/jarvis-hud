import type { Note } from '../../shared/types'
import type { AgendaEvent } from '../agenda'
import type { TimerSnapshot } from '../timer'
import { noteTasks } from '../taskList'

/**
 * The "Bugün" card merges three existing sources instead of keeping a new
 * task/agenda/timer table:
 *
 *   · open checklist items from notes (`noteTasks`)
 *   · today's events already returned by `/api/agenda` (ICS)
 *   · the singleton timer store (`useTimer`)
 *
 * Lower weights surface first. Edit this one object to change the priority;
 * the card itself only renders the ordered result.
 */
export const TODAY_PRIORITY = {
  timerDone: 0,
  taskOverdue: 10,
  taskToday: 20,
  agendaAllDay: 30,
  agendaTimed: 40,
  timerRunning: 50,
  taskUndated: 60,
  timerPaused: 70,
} as const

export const TODAY_ITEM_LIMIT = 3

export type TodayTaskItem = {
  kind: 'task'
  id: string
  priority: number
  title: string
  noteId: string
  noteTitle: string
  index: number
  dueAt: number | null
  updatedAt: number
}

export type TodayAgendaItem = {
  kind: 'agenda'
  id: string
  priority: number
  event: AgendaEvent
}

export type TodayTimerItem = {
  kind: 'timer'
  id: 'timer'
  priority: number
  timer: TimerSnapshot
}

export type TodayItem = TodayTaskItem | TodayAgendaItem | TodayTimerItem

export type TodayInput = {
  notes: readonly Note[]
  events: readonly AgendaEvent[]
  timer: TimerSnapshot
  now?: number
}

/**
 * Full, deterministic ranking. Tasks due after today are deliberately omitted:
 * the card answers "what needs attention today", not "every open task".
 */
export function todayItems({
  notes,
  events,
  timer,
  now = Date.now(),
}: TodayInput): TodayItem[] {
  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const tomorrowStart = new Date(todayStart)
  tomorrowStart.setDate(tomorrowStart.getDate() + 1)
  const from = todayStart.getTime()
  const until = tomorrowStart.getTime()

  const items: TodayItem[] = []

  for (const note of notes) {
    if (note.deleted) continue
    const noteTitle = note.title.trim() || 'Başlıksız not'
    for (const task of noteTasks(note)) {
      if (task.done || !task.text) continue
      if (task.dueAt !== null && task.dueAt >= until) continue
      const priority =
        task.dueAt === null
          ? TODAY_PRIORITY.taskUndated
          : task.dueAt < from
            ? TODAY_PRIORITY.taskOverdue
            : TODAY_PRIORITY.taskToday
      items.push({
        kind: 'task',
        id: `task:${note.id}:${task.index}`,
        priority,
        title: task.text,
        noteId: note.id,
        noteTitle,
        index: task.index,
        dueAt: task.dueAt,
        updatedAt: note.updatedAt,
      })
    }
  }

  events.forEach((event, index) => {
    if (!event.title.trim()) return
    items.push({
      kind: 'agenda',
      id: `agenda:${event.id || index}`,
      priority: event.allDay
        ? TODAY_PRIORITY.agendaAllDay
        : TODAY_PRIORITY.agendaTimed,
      event,
    })
  })

  const total = timer.minutes * 60
  const timerDone = timer.ringing || timer.finished || timer.remaining <= 0
  const timerPaused =
    !timer.running && !timerDone && timer.remaining > 0 && timer.remaining < total

  if (timerDone) {
    items.push({
      kind: 'timer',
      id: 'timer',
      priority: TODAY_PRIORITY.timerDone,
      timer,
    })
  } else if (timer.running) {
    items.push({
      kind: 'timer',
      id: 'timer',
      priority: TODAY_PRIORITY.timerRunning,
      timer,
    })
  } else if (timerPaused) {
    items.push({
      kind: 'timer',
      id: 'timer',
      priority: TODAY_PRIORITY.timerPaused,
      timer,
    })
  }

  return items.sort(compareTodayItems)
}

/** The card shows at most this many of the ranked items. */
export function topTodayItems(
  input: TodayInput,
  limit = TODAY_ITEM_LIMIT,
): TodayItem[] {
  const size = Math.max(0, Math.floor(limit))
  return todayItems(input).slice(0, size)
}

function compareTodayItems(left: TodayItem, right: TodayItem): number {
  if (left.priority !== right.priority) return left.priority - right.priority

  if (left.kind === 'task' && right.kind === 'task') {
    if (left.dueAt !== right.dueAt) {
      if (left.dueAt === null) return 1
      if (right.dueAt === null) return -1
      return left.dueAt - right.dueAt
    }
    return (
      right.updatedAt - left.updatedAt ||
      left.noteTitle.localeCompare(right.noteTitle, 'tr') ||
      left.noteId.localeCompare(right.noteId) ||
      left.index - right.index
    )
  }

  if (left.kind === 'agenda' && right.kind === 'agenda') {
    return (
      Number(right.event.allDay) - Number(left.event.allDay) ||
      left.event.start.localeCompare(right.event.start) ||
      left.event.title.localeCompare(right.event.title, 'tr') ||
      left.event.id.localeCompare(right.event.id)
    )
  }

  return kindOrder(left) - kindOrder(right) || left.id.localeCompare(right.id)
}

function kindOrder(item: TodayItem): number {
  if (item.kind === 'timer') return 0
  if (item.kind === 'task') return 1
  return 2
}
