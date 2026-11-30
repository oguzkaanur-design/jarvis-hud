/** Date-specific reminders created from the HUD calendar. */

export type CalendarReminder = {
  id: string
  /** YYYY-MM-DD in the user's local calendar. */
  day: string
  at: number
  title: string
}

export const CALENDAR_REMINDERS_CHANGED = 'murekkep:calendar-reminders'
const KEY = 'murekkep.calendar-reminders.v1'

function makeId(): string {
  const cryptoApi = window.crypto
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function readCalendarReminders(): CalendarReminder[] {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((value) => {
      const item = value as Partial<CalendarReminder>
      if (
        typeof item.id !== 'string' ||
        typeof item.day !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(item.day) ||
        typeof item.at !== 'number' ||
        !Number.isFinite(item.at) ||
        typeof item.title !== 'string'
      ) {
        return []
      }
      return [
        {
          id: item.id,
          day: item.day,
          at: item.at,
          title: item.title.slice(0, 120),
        },
      ]
    })
  } catch {
    return []
  }
}

function save(items: CalendarReminder[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items))
  } catch {
    // Calendar reminders are local; private mode may refuse storage.
  }
  window.dispatchEvent(new Event(CALENDAR_REMINDERS_CHANGED))
}

export function addCalendarReminder(input: {
  day: string
  at: number
  title: string
}): CalendarReminder | null {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.day) ||
    !Number.isFinite(input.at) ||
    input.at <= Date.now()
  ) {
    return null
  }
  const reminder: CalendarReminder = {
    id: makeId(),
    day: input.day,
    at: input.at,
    title: input.title.trim().slice(0, 120) || 'Takvim hatırlatıcısı',
  }
  save([...readCalendarReminders(), reminder])
  return reminder
}

export function removeCalendarReminder(id: string): void {
  save(readCalendarReminders().filter((item) => item.id !== id))
}

export function calendarRemindersFor(
  items: CalendarReminder[],
  day: string,
): CalendarReminder[] {
  return items
    .filter((item) => item.day === day)
    .sort((a, b) => a.at - b.at)
}

export function calendarReminderTime(at: number): string {
  return new Date(at).toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  })
}
