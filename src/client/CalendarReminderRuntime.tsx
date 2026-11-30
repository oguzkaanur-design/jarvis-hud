import { useEffect, useRef } from 'react'
import {
  CALENDAR_REMINDERS_CHANGED,
  readCalendarReminders,
  removeCalendarReminder,
  type CalendarReminder,
} from './calendarReminders'

/**
 * Calendar reminders are local to this browser. While the site is open, a
 * short interval checks for due reminders, shows a notification when permitted
 * and a toast in every case. Keeping this runtime outside the HUD means
 * closing the calendar or opening a note does not cancel reminders.
 */
export function CalendarReminderRuntime({
  onToast,
}: {
  onToast: (message: string) => void
}) {
  const toastRef = useRef(onToast)
  const firedRef = useRef(new Set<string>())

  useEffect(() => {
    toastRef.current = onToast
  }, [onToast])

  useEffect(() => {
    const fire = (reminder: CalendarReminder) => {
      if (firedRef.current.has(reminder.id)) return
      firedRef.current.add(reminder.id)
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification('Takvim hatırlatıcısı', {
            body: `${reminder.title} · ${reminder.day}`,
            tag: `murekkep-calendar-${reminder.id}`,
          })
        } catch {
          // The in-app toast below is the fallback.
        }
      }
      toastRef.current(`⏰ ${reminder.title}`)
      removeCalendarReminder(reminder.id)
    }

    const check = () => {
      const now = Date.now()
      for (const reminder of readCalendarReminders()) {
        if (reminder.at <= now) fire(reminder)
      }
    }

    check()
    const interval = window.setInterval(check, 10_000)
    window.addEventListener(CALENDAR_REMINDERS_CHANGED, check)
    window.addEventListener('storage', check)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener(CALENDAR_REMINDERS_CHANGED, check)
      window.removeEventListener('storage', check)
    }
  }, [])

  return null
}
