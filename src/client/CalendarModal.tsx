import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalDialog } from './useDialog'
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

function selectedDayParts(key: string): {
  day: number
  weekday: string
  month: string
  year: number
} {
  const { year, month, day } = parseCalendarDayKey(key)
  const date = new Date(year, month - 1, day)
  return {
    day,
    weekday: new Intl.DateTimeFormat('tr-TR', { weekday: 'long' }).format(date),
    month: new Intl.DateTimeFormat('tr-TR', { month: 'long' }).format(date),
    year,
  }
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
  const selectedParts = selectedDayParts(selected)
  const reminderCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const reminder of reminders) {
      counts.set(reminder.day, (counts.get(reminder.day) ?? 0) + 1)
    }
    return counts
  }, [reminders])
  const monthHolidays = useMemo(
    () =>
      Object.values(holidays)
        .filter((item) => item.month === month)
        .sort((left, right) => left.day - right.day),
    [holidays, month],
  )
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

  const { dialogRef, dialogProps } = useModalDialog(onClose)

  const pickDay = (day: number) => {
    const key = calendarDayKey(year, month, day)
    setSelected(key)
    setTime(defaultReminderTime(key, todayKey))
    setTitle('')
    setNotice('')
  }

  const pickKey = (key: string) => {
    const parts = parseCalendarDayKey(key)
    setSelected(key)
    setTime(defaultReminderTime(key, todayKey))
    setTitle('')
    setNotice('')
    if (parts.year !== year) setYear(parts.year)
    if (parts.month !== month) setMonth(parts.month)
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
    <dialog
      ref={dialogRef}
      className="modal calendar-modal"
      aria-label="Takvim ve hatırlatıcılar"
      {...dialogProps}
    >
      <button
        className="modal__scrim"
        aria-label="Kapat"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className="modal__card calendar-sheet">
        <header className="modal__head calendar-sheet__head">
          <div className="calendar-sheet__title">
            <span className="calendar-sheet__kicker">Aylık görünüm</span>
            <h2>Takvim</h2>
            <p>
              {city.name} · Tatiller emojiyle işaretli · {holidayCount} resmi
              tatil
            </p>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            title="Kapat"
            data-autofocus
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
              <div className="calendar-month__title">
                <strong>{monthLabel}</strong>
                <small>
                  {monthHolidays.length
                    ? `${monthHolidays.length} tatil`
                    : 'Tatil yok'}{' '}
                  · {count} gün
                </small>
              </div>
              <button
                type="button"
                className="calendar-month__today"
                onClick={goToday}
              >
                Bugün
              </button>
              <button
                type="button"
                className="calendar-month__arrow"
                onClick={() => moveMonth(1)}
                aria-label="Sonraki ay"
                title="Sonraki ay"
              >
                ›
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
                  holiday
                    ? `${holiday.emoji} ${holiday.name} · ${holiday.german}`
                    : '',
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
                    <span className="calendar-day__top">
                      <span className="calendar-day__num">{day}</span>
                      {holiday && (
                        <span
                          className="calendar-day__emoji"
                          aria-hidden="true"
                        >
                          {holiday.emoji}
                        </span>
                      )}
                    </span>
                    {holiday && (
                      <span className="calendar-day__holiday">
                        {holiday.name}
                      </span>
                    )}
                    {reminderCount > 0 && (
                      <span
                        className="calendar-day__reminder"
                        aria-hidden="true"
                      >
                        {reminderCount > 1 ? reminderCount : ''}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>

            {monthHolidays.length > 0 && (
              <div
                className="calendar-month__strip"
                aria-label="Bu ayın tatilleri"
              >
                <span className="calendar-month__strip-label">
                  Bu ayın tatilleri
                </span>
                <div className="calendar-month__strip-list">
                  {monthHolidays.map((holiday) => (
                    <button
                      key={holiday.key}
                      type="button"
                      onClick={() => pickKey(holiday.key)}
                      title={`${holiday.name} · ${holiday.german}`}
                    >
                      <span aria-hidden="true">{holiday.emoji}</span>
                      <b>{holiday.day}</b>
                      <span>{holiday.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="calendar-legend">
              <span>
                <i className="is-holiday" aria-hidden="true" /> Tatil günü
              </span>
              <span>
                <i className="is-reminder" aria-hidden="true" /> Hatırlatıcı
              </span>
              <span className="calendar-legend__hint">
                Emoji, günün tatilini gösterir.
              </span>
            </p>
          </section>

          <aside className="calendar-day-panel">
            <div className="calendar-date-card">
              <span className="calendar-date-card__day">
                {selectedParts.day}
              </span>
              <div>
                <p className="calendar-day-panel__eyebrow">Seçili gün</p>
                <h3>{selectedParts.weekday}</h3>
                <small>
                  {selectedParts.month} {selectedParts.year}
                </small>
              </div>
            </div>

            {selectedHoliday ? (
              <div className="calendar-holiday">
                <span className="calendar-holiday__emoji" aria-hidden="true">
                  {selectedHoliday.emoji}
                </span>
                <div className="calendar-holiday__copy">
                  <span className="calendar-holiday__badge">Resmi tatil</span>
                  <strong>{selectedHoliday.name}</strong>
                  <small>{selectedHoliday.german}</small>
                  {selectedHoliday.note && (
                    <p>{selectedHoliday.note}</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="calendar-free-day">
                <span aria-hidden="true">🗓️</span>
                <p>
                  Bu gün Bavyera’da resmi tatil değil. Aşağıdan bir hatırlatıcı
                  ekleyebilirsin.
                </p>
              </div>
            )}

            <section className="calendar-reminders" aria-label="Hatırlatıcılar">
              <div className="calendar-reminders__head">
                <h4>Hatırlatıcılar</h4>
                <small>
                  {selectedReminders.length
                    ? `${selectedReminders.length} kayıt`
                    : 'henüz yok'}
                </small>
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
          </aside>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
