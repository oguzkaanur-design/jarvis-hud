import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { City } from './cities'
import {
  addCalendarReminder,
  calendarReminderTime,
  calendarRemindersFor,
  CALENDAR_REMINDERS_CHANGED,
  readCalendarReminders,
  removeCalendarReminder,
  type CalendarReminder,
} from './calendarReminders'
import {
  bavarianHolidayMap,
  calendarDayKey,
  daysInMonth,
  parseCalendarDayKey,
} from './holidays'
import { requestReminderPermission } from './reminders'

const WEEKDAYS = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pa']
const MONTHS = [
  'Ocak',
  'Şubat',
  'Mart',
  'Nisan',
  'Mayıs',
  'Haziran',
  'Temmuz',
  'Ağustos',
  'Eylül',
  'Ekim',
  'Kasım',
  'Aralık',
]

const pad = (value: number) => String(value).padStart(2, '0')

function todayParts(tz: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value)
  return { year: pick('year'), month: pick('month'), day: pick('day') }
}

function defaultReminderTime(day: string, todayKey: string): string {
  if (day === todayKey) {
    const next = new Date(Date.now() + 60 * 60 * 1000)
    return `${pad(next.getHours())}:${pad(next.getMinutes())}`
  }
  return '09:00'
}

function selectedDayLabel(key: string): string {
  const { year, month, day } = parseCalendarDayKey(key)
  const date = new Date(year, month - 1, day)
  return new Intl.DateTimeFormat('tr-TR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

export function CalendarModal({
  city,
  onClose,
}: {
  city: City
  onClose: () => void
}) {
  const today = todayParts(city.tz)
  const todayKey = calendarDayKey(today.year, today.month, today.day)
  const [year, setYear] = useState(today.year)
  const [month, setMonth] = useState(today.month)
  const [selected, setSelected] = useState(todayKey)
  const [time, setTime] = useState(() =>
    defaultReminderTime(todayKey, todayKey),
  )
  const [title, setTitle] = useState('')
  const [notice, setNotice] = useState('')
  const [reminders, setReminders] = useState<CalendarReminder[]>(() =>
    readCalendarReminders(),
  )

  const holidays = useMemo(() => bavarianHolidayMap(year), [year])
  const selectedHoliday = holidays[selected]
  const selectedReminders = calendarRemindersFor(reminders, selected)
  const reminderCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const reminder of reminders) {
      counts.set(reminder.day, (counts.get(reminder.day) ?? 0) + 1)
    }
    return counts
  }, [reminders])
  const holidayCount = Object.keys(holidays).length
  const monthLabel = `${MONTHS[month - 1]} ${year}`

  const first = new Date(Date.UTC(year, month - 1, 1))
  const lead = (first.getUTCDay() + 6) % 7
  const count = daysInMonth(year, month)
  const cells: (number | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, index) => index + 1),
  ]

  useEffect(() => {
    const refresh = () => setReminders(readCalendarReminders())
    window.addEventListener(CALENDAR_REMINDERS_CHANGED, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(CALENDAR_REMINDERS_CHANGED, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const pickDay = (day: number) => {
    const key = calendarDayKey(year, month, day)
    setSelected(key)
    setTime(defaultReminderTime(key, todayKey))
    setTitle('')
    setNotice('')
  }

  const moveMonth = (delta: number) => {
    const next = new Date(year, month - 1 + delta, 1)
    const nextYear = next.getFullYear()
    const nextMonth = next.getMonth() + 1
    const key = calendarDayKey(nextYear, nextMonth, 1)
    setYear(nextYear)
    setMonth(nextMonth)
    setSelected(key)
    setTime(defaultReminderTime(key, todayKey))
    setTitle('')
    setNotice('')
  }

  const goToday = () => {
    const current = todayParts(city.tz)
    const key = calendarDayKey(current.year, current.month, current.day)
    setYear(current.year)
    setMonth(current.month)
    setSelected(key)
    setTime(defaultReminderTime(key, todayKey))
    setTitle('')
    setNotice('')
  }

  const addReminder = () => {
    const at = new Date(`${selected}T${time}:00`).getTime()
    if (!Number.isFinite(at)) {
      setNotice('Geçerli bir saat seç.')
      return
    }
    if (at <= Date.now() + 30_000) {
      setNotice('Hatırlatıcı en az yarım dakika sonrası için kurulabilir.')
      return
    }
    const created = addCalendarReminder({
      day: selected,
      at,
      title: title.trim() || selectedHoliday?.name || 'Takvim hatırlatıcısı',
    })
    if (!created) {
      setNotice('Hatırlatıcı kaydedilemedi.')
      return
    }
    setReminders(readCalendarReminders())
    setTitle('')
    setNotice('Hatırlatıcı eklendi.')
    requestReminderPermission()
  }

  const removeReminder = (id: string) => {
    removeCalendarReminder(id)
    setReminders(readCalendarReminders())
    setNotice('Hatırlatıcı kaldırıldı.')
  }

  return createPortal(
    <div
      className="modal calendar-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Takvim ve hatırlatıcılar"
    >
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card calendar-sheet">
        <header className="modal__head calendar-sheet__head">
          <div>
            <h2>Takvim</h2>
            <p>
              Bavyera resmi tatilleri kırmızı işaretli · {holidayCount} gün
            </p>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            title="Kapat"
          >
            ×
          </button>
        </header>

        <div className="calendar-sheet__body">
          <section className="calendar-month" aria-label={monthLabel}>
            <div className="calendar-month__nav">
              <button
                type="button"
                className="calendar-month__arrow"
                onClick={() => moveMonth(-1)}
                aria-label="Önceki ay"
                title="Önceki ay"
              >
                ‹
              </button>
              <strong>{monthLabel}</strong>
              <button
                type="button"
                className="calendar-month__arrow"
                onClick={() => moveMonth(1)}
                aria-label="Sonraki ay"
                title="Sonraki ay"
              >
                ›
              </button>
              <button
                type="button"
                className="calendar-month__today"
                onClick={goToday}
              >
                Bugün
              </button>
            </div>

            <div className="calendar-weekdays" aria-hidden="true">
              {WEEKDAYS.map((day) => (
                <span key={day}>{day}</span>
              ))}
            </div>

            <div className="calendar-days">
              {cells.map((day, index) => {
                if (!day) {
                  return (
                    <span className="calendar-day is-empty" key={index} />
                  )
                }
                const key = calendarDayKey(year, month, day)
                const holiday = holidays[key]
                const reminderCount = reminderCounts.get(key) ?? 0
                const classes = [
                  'calendar-day',
                  key === todayKey ? 'is-today' : '',
                  key === selected ? 'is-selected' : '',
                  holiday ? 'is-holiday' : '',
                  reminderCount ? 'has-reminder' : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                const title = [
                  holiday ? `${holiday.name} · ${holiday.german}` : '',
                  reminderCount ? `${reminderCount} hatırlatıcı` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <button
                    key={key}
                    type="button"
                    className={classes}
                    onClick={() => pickDay(day)}
                    aria-pressed={key === selected}
                    aria-label={`${day} ${MONTHS[month - 1]} ${year}${
                      holiday ? `, ${holiday.name}` : ''
                    }${reminderCount ? `, ${reminderCount} hatırlatıcı` : ''}`}
                    title={title || undefined}
                  >
                    <span>{day}</span>
                    {holiday && <i aria-hidden="true" />}
                    {reminderCount > 0 && (
                      <span className="calendar-day__reminder" aria-hidden="true" />
                    )}
                  </button>
                )
              })}
            </div>

            <p className="calendar-legend">
              <i aria-hidden="true" /> Bavyera resmi tatili
              <span>· kırmızı gün</span>
              <span className="calendar-legend__reminder">
                <i aria-hidden="true" /> Hatırlatıcı
              </span>
            </p>
          </section>

          <aside className="calendar-day-panel">
            <p className="calendar-day-panel__eyebrow">Seçili gün</p>
            <h3>{selectedDayLabel(selected)}</h3>

            {selectedHoliday ? (
              <div className="calendar-holiday">
                <span className="calendar-holiday__badge">Resmi tatil</span>
                <strong>{selectedHoliday.name}</strong>
                <small>{selectedHoliday.german}</small>
                {selectedHoliday.note && (
                  <p>{selectedHoliday.note}</p>
                )}
              </div>
            ) : (
              <p className="calendar-day-panel__empty">
                Bu gün Bavyera’da resmi tatil değil.
              </p>
            )}

            <section className="calendar-reminders" aria-label="Hatırlatıcılar">
              <div className="calendar-reminders__head">
                <h4>Hatırlatıcı</h4>
                <small>{selectedReminders.length || 'yok'}</small>
              </div>

              {selectedReminders.length > 0 && (
                <ul className="calendar-reminder-list">
                  {selectedReminders.map((reminder) => (
                    <li key={reminder.id}>
                      <time dateTime={new Date(reminder.at).toISOString()}>
                        {calendarReminderTime(reminder.at)}
                      </time>
                      <span>{reminder.title}</span>
                      <button
                        type="button"
                        onClick={() => removeReminder(reminder.id)}
                        aria-label={`${reminder.title} hatırlatıcısını kaldır`}
                        title="Hatırlatıcıyı kaldır"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form
                className="calendar-reminder-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  addReminder()
                }}
              >
                <label>
                  <span>Saat</span>
                  <input
                    type="time"
                    value={time}
                    onChange={(event) => {
                      setTime(event.target.value)
                      setNotice('')
                    }}
                    required
                  />
                </label>
                <label>
                  <span>Başlık</span>
                  <input
                    type="text"
                    value={title}
                    maxLength={120}
                    placeholder={selectedHoliday?.name || 'Örn. ilaç / arama'}
                    onChange={(event) => {
                      setTitle(event.target.value)
                      setNotice('')
                    }}
                  />
                </label>
                <button type="submit" className="primary">
                  Hatırlatıcı ekle
                </button>
              </form>

              {notice && (
                <p
                  className={`calendar-reminder-notice${
                    notice === 'Hatırlatıcı eklendi.' ? ' is-ok' : ''
                  }`}
                  role="status"
                >
                  {notice}
                </p>
              )}
              <p className="calendar-reminder-hint">
                Bildirim izni varsa saatinde tarayıcı bildirimi, her durumda
                site içi uyarı gösterilir.
              </p>
            </section>

            <p className="calendar-day-panel__hint">
              Kırmızı bir güne tıklayarak hangi tatil olduğunu görebilirsin.
            </p>
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  )
}
