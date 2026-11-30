/**
 * Cockpit widgets
 * ---------------------------------------------------------------------------
 * Every card that lives on the HUD board: notes counters, the calendar and
 * agenda, quick tasks, system status, world clocks, the timer and the core
 * clock. The catalog that names and orders them is `registry.tsx`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { motion } from 'motion/react'
import type { Note } from '../../../shared/types'
import type { SyncStatus } from '../../useNotes'
import { CITIES, type City } from '../../cities'
import { formatterFor, useNow } from '../clock'
import { HudSkeleton, useHudIntro } from '../hudKit'
import {
  appendTask,
  noteTasks,
  removeTaskAt,
  updateTaskText,
  type TaskEntry,
} from '../../taskList'
import { exitDayReset, exitTasks, findExitNote } from '../exit'
import {
  deleteAgendaFeed,
  loadAgenda,
  saveAgendaFeed,
  type AgendaEvent,
  type AgendaResponse,
} from '../../agenda'
import {
  CALENDAR_REMINDERS_CHANGED,
  readCalendarReminders,
  type CalendarReminder,
} from '../../calendarReminders'
import { bavarianHolidayMap, calendarDayKey } from '../../holidays'
import {
  resetTimer,
  selectTimerMinutes,
  silenceTimer,
  TIMER_MAX_MINUTES,
  TIMER_MIN_MINUTES,
  TIMER_PRESETS,
  toggleTimer,
  useTimer,
  type TimerSnapshot,
} from '../../timer'
import { TODAY_ITEM_LIMIT, todayItems, type TodayItem } from '../today'
import { greetingFor, RISE, two, zoneParts } from './shared'

function FoldersWidget({
  notebooks,
  total,
  onLibrary,
}: {
  notebooks: [string, number][]
  total: number
  onLibrary: () => void
}) {
  const intro = useHudIntro()
  return (
    <motion.button
      type="button"
      className="hud-widget hud-widget--folders"
      initial={intro ? { opacity: 0, y: 46, scale: 0.96 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...RISE, delay: 0.3 }}
      whileHover={{ y: -4, scale: 1.02 }}
      onClick={onLibrary}
    >
      <span className="hud-widget__shine" aria-hidden="true" />
      <header className="hud-widget__head">
        <span className="hud-widget__kind">Defterler</span>
        <span className="hud-widget__age">{notebooks.length}</span>
      </header>
      {notebooks.length === 0 ? (
        <p className="hud-widget__excerpt">
          Henüz defter yok. Kitaplıktan ilkini oluştur.
        </p>
      ) : (
        <ul className="hud-folders">
          {notebooks.slice(0, 3).map(([name, count]) => (
            <li key={name}>
              <span>{name}</span>
              <b>{count}</b>
            </li>
          ))}
        </ul>
      )}
      <footer className="hud-widget__foot">
        <span>{total} not · tüm kitaplık</span>
        <span className="hud-widget__open" aria-hidden="true">
          ↗
        </span>
      </footer>
    </motion.button>
  )
}

function MissionWidget({
  counts,
  onSearch,
  onLibrary,
}: {
  counts: Record<string, number>
  onSearch: () => void
  onLibrary: () => void
}) {
  const intro = useHudIntro()
  return (
    <motion.div
      className="hud-widget hud-widget--mission"
      initial={intro ? { opacity: 0, y: 46, scale: 0.96 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...RISE, delay: 0.36 }}
    >
      <span className="hud-widget__shine" aria-hidden="true" />
      <header className="hud-widget__head">
        <span className="hud-widget__kind">Görev özeti</span>
        <span className="hud-widget__age">canlı</span>
      </header>
      <div className="hud-meters">
        <div>
          <b>{counts.tasks ?? 0}</b>
          <small>açık görev</small>
        </div>
        <div>
          <b>{counts.pinned ?? 0}</b>
          <small>sabit not</small>
        </div>
        <div>
          <b>{counts.archive ?? 0}</b>
          <small>arşiv</small>
        </div>
      </div>
      <footer className="hud-widget__foot">
        <button type="button" onClick={onSearch}>
          Ara
        </button>
        <button type="button" onClick={onLibrary}>
          Kitaplık
        </button>
      </footer>
    </motion.div>
  )
}

/* ---------------------------- live instruments --------------------------- */

/** Shared entrance for the four instrument tiles under the ring. */
function Mini({
  title,
  accent,
  delay,
  children,
  onOpen,
}: {
  title: string
  accent: string
  delay: number
  children: ReactNode
  onOpen?: () => void
}) {
  const intro = useHudIntro()
  return (
    <motion.article
      className="hud-mini"
      initial={intro ? { opacity: 0, y: 48, scale: 0.96 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...RISE, delay }}
      whileHover={{ y: -4 }}
    >
      <span className="hud-widget__shine" aria-hidden="true" />
      <header className="hud-mini__head">
        {onOpen ? (
          // The open action lives on the header instead of the whole card: a
          // card-wide button hid the calendar cells from screen readers.
          <button type="button" className="hud-mini__open" onClick={onOpen}>
            <span className="hud-mini__title">{title}</span>
            <span className="hud-mini__accent">{accent}</span>
            <span className="sr-only"> — aç</span>
          </button>
        ) : (
          <>
            <span className="hud-mini__title">{title}</span>
            <span className="hud-mini__accent">{accent}</span>
          </>
        )}
      </header>
      {children}
    </motion.article>
  )
}

/** Today's date in the chosen city, as calendar fields (month is 1-12). */
const DAY_FIELDS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}

function zonedToday(tz: string): { year: number; month: number; day: number } {
  const parts = formatterFor('en-CA', {
    ...DAY_FIELDS,
    timeZone: tz,
  }).formatToParts(new Date())
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: pick('year'), month: pick('month'), day: pick('day') }
}

function zonedDayKey(tz: string, now = new Date()): string {
  const parts = formatterFor('en-CA', {
    ...DAY_FIELDS,
    timeZone: tz,
  }).formatToParts(now)
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '01'
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

function MiniCalendarWidget({
  city,
  onOpen,
}: {
  city: City
  onOpen: () => void
}) {
  const today = zonedToday(city.tz)
  const [reminders, setReminders] = useState<CalendarReminder[]>(() =>
    readCalendarReminders(),
  )
  useEffect(() => {
    const refresh = () => setReminders(readCalendarReminders())
    window.addEventListener(CALENDAR_REMINDERS_CHANGED, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(CALENDAR_REMINDERS_CHANGED, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  const reminderCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const reminder of reminders) {
      counts.set(reminder.day, (counts.get(reminder.day) ?? 0) + 1)
    }
    return counts
  }, [reminders])
  const first = new Date(Date.UTC(today.year, today.month - 1, 1))
  // Monday-first weekday index for the 1st of the month.
  const lead = (first.getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(today.year, today.month, 0)).getUTCDate()
  const monthLabel = formatterFor('tr-TR', {
    timeZone: city.tz,
    month: 'long',
    year: 'numeric',
  }).format(new Date())
  const holidays = bavarianHolidayMap(today.year)

  const cells: (number | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ]

  return (
    <Mini
      title="Takvim"
      accent={monthLabel}
      delay={0.42}
      onOpen={onOpen}
    >
      <div className="hud-cal">
        {['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pa'].map((day) => (
          <span key={day} className="hud-cal__dow">
            {day}
          </span>
        ))}
        {cells.map((day, index) => {
          const key = day
            ? calendarDayKey(today.year, today.month, day)
            : undefined
          const holiday = key ? holidays[key] : undefined
          const reminderCount = key ? reminderCounts.get(key) ?? 0 : 0
          const title = [
            holiday ? `${holiday.emoji} ${holiday.name} · ${holiday.german}` : '',
            reminderCount ? `${reminderCount} hatırlatıcı` : '',
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <span
              key={index}
              className={`hud-cal__day${
                day === today.day ? ' is-today' : ''
              }${day && holiday ? ' is-holiday' : ''}${
                reminderCount > 0 ? ' has-reminder' : ''
              }${
                day ? '' : ' is-empty'
              }`}
              title={title || undefined}
            >
              {day ?? ''}
              {day && holiday && (
                <>
                  <span className="hud-cal__emoji" aria-hidden="true">
                    {holiday.emoji}
                  </span>
                  <span className="sr-only"> {holiday.name}</span>
                </>
              )}
              {reminderCount > 0 && (
                <>
                  <span className="sr-only"> {reminderCount} hatırlatıcı</span>
                  <span className="hud-cal__mark" aria-hidden="true" />
                </>
              )}
            </span>
          )
        })}
      </div>
    </Mini>
  )
}

function agendaTime(event: AgendaEvent): string {
  if (event.allDay) return 'Tüm gün'
  if (!event.start) return '—'
  return event.end && event.end !== event.start
    ? `${event.start}–${event.end}`
    : event.start
}

function agendaSource(source: AgendaResponse['source']): string {
  if (source === 'google') return 'Google Takvim'
  if (source === 'outlook') return 'Outlook'
  return 'ICS'
}

function timerShortLabel(timer: TimerSnapshot): string {
  if (timer.ringing) return 'zil çalıyor'
  if (timer.finished || timer.remaining <= 0) return 'süre doldu'
  if (timer.running) return `${clockLabel(timer.remaining)} kaldı`
  if (timer.remaining < timer.minutes * 60) return 'duraklatıldı'
  return `${timer.minutes} dk hazır`
}

function timerItemLabel(timer: TimerSnapshot): string {
  if (timer.ringing) return 'Zil çalıyor · sesi kesmek için aç'
  if (timer.finished || timer.remaining <= 0)
    return 'Süre doldu · yeniden başlatmak için aç'
  if (timer.running) return `${clockLabel(timer.remaining)} kaldı`
  if (timer.remaining < timer.minutes * 60)
    return `Duraklatıldı · ${clockLabel(timer.remaining)} kaldı`
  return `${timer.minutes} dk hazır`
}

function clockLabel(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  return `${two(Math.floor(safe / 60))}:${two(safe % 60)}`
}

function todayItemTitle(item: TodayItem): string {
  if (item.kind === 'task') return item.title
  if (item.kind === 'agenda') return item.event.title
  return 'Zamanlayıcı'
}

function todayItemMeta(item: TodayItem, now: number): string {
  if (item.kind === 'task') {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    const due =
      item.dueAt === null
        ? 'Tarihsiz'
        : item.dueAt < start.getTime()
          ? 'Gecikmiş'
          : 'Bugün'
    return `${item.noteTitle} · ${due}`
  }
  if (item.kind === 'agenda') {
    return [agendaTime(item.event), item.event.location]
      .filter(Boolean)
      .join(' · ')
  }
  return timerItemLabel(item.timer)
}

function TodayWidget({
  city,
  notes,
  onOpenTask,
  onOpenTasks,
  onOpenCalendar,
  onOpenTimer,
}: {
  city: City
  notes: Note[]
  onOpenTask: (noteId: string) => void
  onOpenTasks: () => void
  onOpenCalendar: () => void
  onOpenTimer: () => void
}) {
  const [day, setDay] = useState(() => zonedDayKey(city.tz))
  const [data, setData] = useState<AgendaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [setupError, setSetupError] = useState('')
  const requestSeq = useRef(0)
  const timer = useTimer()

  const refresh = useCallback(
    async (quiet = false, force = false) => {
      const seq = ++requestSeq.current
      if (!quiet) setLoading(true)
      try {
        const next = await loadAgenda(day, city.tz, force)
        if (seq !== requestSeq.current) return
        setData(next)
        setError(next.error ?? '')
        setSetupError('')
      } catch (cause) {
        if (seq !== requestSeq.current) return
        setError(cause instanceof Error ? cause.message : 'Ajanda yüklenemedi.')
      } finally {
        if (seq === requestSeq.current) setLoading(false)
      }
    },
    [day, city.tz],
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const interval = window.setInterval(
      () => void refresh(true),
      5 * 60 * 1000,
    )
    return () => window.clearInterval(interval)
  }, [refresh])

  useEffect(() => {
    setDay((current) => {
      const next = zonedDayKey(city.tz)
      return current === next ? current : next
    })
    const interval = window.setInterval(() => {
      const next = zonedDayKey(city.tz)
      setDay((current) => (current === next ? current : next))
    }, 60 * 1000)
    return () => window.clearInterval(interval)
  }, [city.tz])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next = url.trim()
    if (!next || saving) return
    setSaving(true)
    setSetupError('')
    try {
      await saveAgendaFeed(next)
      setUrl('')
      setEditing(false)
      await refresh()
    } catch (cause) {
      setSetupError(
        cause instanceof Error ? cause.message : 'Takvim bağlanamadı.',
      )
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!window.confirm('Takvim kaynağı kaldırılsın mı?')) return
    requestSeq.current += 1
    setSaving(true)
    setSetupError('')
    try {
      await deleteAgendaFeed()
      setData({
        configured: false,
        source: null,
        events: [],
        day,
        updatedAt: null,
      })
      setError('')
      setEditing(false)
    } catch (cause) {
      setSetupError(
        cause instanceof Error ? cause.message : 'Takvim kaldırılamadı.',
      )
    } finally {
      setSaving(false)
    }
  }

  const configured = Boolean(data?.configured)
  const now = Date.now()
  const ranked = todayItems({
    notes,
    events: data?.events ?? [],
    timer,
    now,
  })
  const shown = ranked.slice(0, TODAY_ITEM_LIMIT)
  const todayTaskCount = ranked.filter((item) => item.kind === 'task').length
  const dateLabel = formatterFor('tr-TR', {
    timeZone: city.tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(now))
  const source = agendaSource(data?.source ?? null)
  const agendaStatus =
    loading && !data
      ? 'Ajanda yükleniyor…'
      : error
        ? ''
        : configured
          ? `${data?.events.length ?? 0} etkinlik`
          : ''
  const timerStatus = timerShortLabel(timer)
  const setup = (
    <form className="hud-agenda-form" onSubmit={submit}>
      <label htmlFor="hud-agenda-url">ICS adresi</label>
      <input
        id="hud-agenda-url"
        type="url"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        placeholder="https://calendar.google.com/…/basic.ics"
        autoComplete="off"
        spellCheck={false}
        required
      />
      <button
        className="hud-agenda__save"
        type="submit"
        disabled={saving || !url.trim()}
      >
        {saving ? 'Bağlanıyor…' : 'Bağla'}
      </button>
      <p className="hud-agenda__hint">
        Google Takvim “Gizli adres (ICS)” veya Outlook “Takvimi yayımla”
        bağlantısı. Adres yalnızca sunucuda saklanır; bu ekrana geri gelmez.
      </p>
      {(setupError || error) && (
        <p className="hud-agenda__error">{setupError || error}</p>
      )}
      {editing && (
        <button
          className="hud-agenda__cancel"
          type="button"
          onClick={() => {
            setEditing(false)
            setSetupError('')
          }}
        >
          Vazgeç
        </button>
      )}
    </form>
  )

  const openItem = (item: TodayItem) => {
    if (item.kind === 'task') onOpenTask(item.noteId)
    else if (item.kind === 'agenda') onOpenCalendar()
    else onOpenTimer()
  }

  return (
    <Mini
      title="Bugün"
      accent={
        ranked.length
          ? `${Math.min(ranked.length, TODAY_ITEM_LIMIT)} öncelik`
          : loading
            ? 'yükleniyor'
            : 'sakin'
      }
      delay={0.45}
    >
      <div className="hud-today">
        <p className="hud-today__date">
          {dateLabel}
          {configured ? ` · ${source}` : ''}
        </p>

        {shown.length === 0 ? (
          loading && !data ? (
            <HudSkeleton lines={3} />
          ) : (
            <p className="hud-mini__empty">
              Bugün için öncelikli bir öğe yok.
            </p>
          )
        ) : (
          <ol className="hud-today__list">
            {shown.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`hud-today__item is-${item.kind}`}
                  onClick={() => openItem(item)}
                  title={`${todayItemTitle(item)} — ${todayItemMeta(item, now)}`}
                >
                  <span className="hud-today__glyph" aria-hidden="true">
                    {item.kind === 'task' ? '☑' : item.kind === 'agenda' ? '◷' : '◔'}
                  </span>
                  <span className="hud-today__copy">
                    <strong>{todayItemTitle(item)}</strong>
                    <small>{todayItemMeta(item, now)}</small>
                  </span>
                  <span className="hud-today__arrow" aria-hidden="true">
                    ↗
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}

        {ranked.length > TODAY_ITEM_LIMIT && (
          <p className="hud-today__more">
            +{ranked.length - TODAY_ITEM_LIMIT} öğe daha
          </p>
        )}

        <p className="hud-today__sources">
          {agendaStatus && <span>{agendaStatus}</span>}
          <span>
            {todayTaskCount ? `${todayTaskCount} görev` : 'bugün görev yok'}
          </span>
          <span>Zamanlayıcı {timerStatus}</span>
        </p>

        {!configured && !loading && !editing && !error && (
          <p className="hud-today__missing">
            <span>Ajanda bağlı değil.</span>
            <button type="button" onClick={() => setEditing(true)}>
              ICS bağla
            </button>
          </p>
        )}

        {error && !editing && (
          <p className="hud-agenda__error">
            <span role="alert">
              {error}
              {data?.stale ? ' · son veri' : ''}
            </span>
            <button type="button" onClick={() => void refresh(false, true)}>
              Yenile
            </button>
            {!configured && (
              <button type="button" onClick={() => setEditing(true)}>
                ICS bağla
              </button>
            )}
          </p>
        )}

        {editing && setup}

        {configured && !editing && (
          <div className="hud-today__agenda-actions">
            <span>{source}</span>
            <button type="button" onClick={() => void refresh(false, true)}>
              Yenile
            </button>
            <button type="button" onClick={() => setEditing(true)}>
              Değiştir
            </button>
            <button
              type="button"
              className="is-danger"
              onClick={() => void remove()}
              disabled={saving}
            >
              Kaldır
            </button>
          </div>
        )}

        {setupError && !editing && (
          <p className="hud-agenda__error" role="alert">
            {setupError}
          </p>
        )}

        <div className="hud-today__links">
          <button type="button" onClick={onOpenTasks}>
            Tüm görevler
          </button>
          <button type="button" onClick={onOpenCalendar}>
            Takvim
          </button>
          <button type="button" onClick={onOpenTimer}>
            Zamanlayıcı
          </button>
        </div>
      </div>
    </Mini>
  )
}

/**
 * Seven-day task density: finished tasks over every task in the notes touched
 * that day. A note's `updatedAt` moves when its checklist changes, so the bar
 * rises on the day work was actually done — no extra table needed.
 */
function WeekBars({ notes }: { notes: Note[] }) {
  const days = useMemo(() => {
    const dayKey = (date: Date) =>
      formatterFor('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date)
    const week = Array.from({ length: 7 }, (_, index) => {
      const date = new Date()
      date.setDate(date.getDate() - (6 - index))
      return {
        key: dayKey(date),
        label: formatterFor('tr-TR', { weekday: 'short' }).format(date),
        done: 0,
        total: 0,
      }
    })
    const buckets = new Map(week.map((day) => [day.key, day]))
    for (const note of notes) {
      if (note.deleted) continue
      const bucket = buckets.get(dayKey(new Date(note.updatedAt)))
      if (!bucket) continue
      for (const task of noteTasks(note)) {
        if (!task.text) continue
        bucket.total += 1
        if (task.done) bucket.done += 1
      }
    }
    return week
  }, [notes])

  const done = days.reduce((sum, day) => sum + day.done, 0)
  const total = days.reduce((sum, day) => sum + day.total, 0)
  const label = total
    ? `Son 7 gün: ${total} görevin ${done} tanesi tamamlandı.`
    : 'Son 7 günde görev yok.'

  return (
    <div className="hud-week" role="img" aria-label={label}>
      <p className="hud-week__head" aria-hidden="true">
        Haftalık doluluk
        <span>{total ? `${done}/${total}` : '—'}</span>
      </p>
      <div className="hud-week__bars" aria-hidden="true">
        {days.map((day) => {
          const ratio = day.total ? day.done / day.total : 0
          return (
            <span className="hud-week__day" key={day.key}>
              <span className="hud-week__track">
                <span
                  className="hud-week__fill"
                  style={{ height: `${Math.max(6, Math.round(ratio * 100))}%` }}
                />
              </span>
              <em>{day.label}</em>
            </span>
          )
        })}
      </div>
    </div>
  )
}

function QuickTasksWidget({
  notes,
  onToggle,
  onAdd,
}: {
  notes: Note[]
  onToggle: (noteId: string, index: number) => void
  onAdd: (text: string) => void
}) {
  const [draft, setDraft] = useState('')
  const submit = () => {
    const text = draft.trim()
    if (!text) return
    onAdd(text)
    setDraft('')
  }
  const items = useMemo(() => {
    const list: {
      noteId: string
      noteTitle: string
      index: number
      text: string
      done: boolean
    }[] = []
    for (const note of notes) {
      if (note.deleted) continue
      for (const task of noteTasks(note)) {
        if (!task.text) continue
        list.push({
          noteId: note.id,
          noteTitle: note.title.trim() || 'Başlıksız not',
          index: task.index,
          text: task.text,
          done: task.done,
        })
      }
    }
    list.sort((a, b) => Number(a.done) - Number(b.done))
    return list.slice(0, 4)
  }, [notes])

  const open = items.filter((item) => !item.done).length

  return (
    <Mini title="Hızlı görevler" accent={`${open} açık`} delay={0.48}>
      {items.length === 0 ? (
        <p className="hud-mini__empty">
          Henüz görev yok — aşağıya yaz, "Görevler" notuna eklensin.
        </p>
      ) : (
        <ul className="hud-tasks">
          {items.map((item) => (
            <li key={`${item.noteId}-${item.index}`}>
              <button
                type="button"
                className={`hud-task${item.done ? ' is-done' : ''}`}
                onClick={() => onToggle(item.noteId, item.index)}
                title={`${item.noteTitle} — ${item.text}`}
              >
                <span className="hud-task__box" aria-hidden="true">
                  {item.done ? '✓' : ''}
                </span>
                <span className="hud-task__text">{item.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <WeekBars notes={notes} />
      <form
        className="hud-task-add"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            submit()
          }}
          placeholder="Görev ekle…"
          aria-label="Görev ekle"
          maxLength={160}
        />
        <button type="submit" aria-label="Görevi ekle" title="Görevi ekle">
          +
        </button>
      </form>
    </Mini>
  )
}

function ExitChecklistWidget({
  city,
  notes,
  exitDay,
  onExitDay,
  onUpdate,
  onToggle,
  onOpen,
}: {
  city: City
  notes: Note[]
  exitDay?: string
  onExitDay: (day: string) => void
  onUpdate: (body: string) => void
  onToggle: (noteId: string, index: number) => void
  onOpen: (noteId: string) => void
}) {
  const note = useMemo(() => findExitNote(notes), [notes])
  const items = useMemo(() => exitTasks(note), [note])
  const [day, setDay] = useState(() => zonedDayKey(city.tz))
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const resetFor = useRef('')

  // A daily ritual follows the same city clock as the Today card and agenda;
  // this one-minute tick changes the day without a timer running.
  useEffect(() => {
    const tick = () => {
      const next = zonedDayKey(city.tz)
      setDay((current) => (current === next ? current : next))
    }
    tick()
    const interval = window.setInterval(tick, 60_000)
    return () => window.clearInterval(interval)
  }, [city.tz])

  /** A recorded earlier day clears the boxes once; items and order stay. */
  useEffect(() => {
    if (!note || items.length === 0) return
    const reset = exitDayReset(day, exitDay, note.body)
    if (!reset) {
      resetFor.current = day
      return
    }
    if (resetFor.current === day) return
    resetFor.current = day
    if (reset.body !== null) onUpdate(reset.body)
    onExitDay(reset.day)
  }, [day, exitDay, items.length, note, onExitDay, onUpdate])

  const dateLabel = formatterFor('tr-TR', {
    timeZone: city.tz,
    day: 'numeric',
    month: 'long',
  }).format(new Date())
  const done = items.filter((task) => task.done).length

  const add = (event: FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    onUpdate(appendTask(note?.body ?? '', text))
    setDraft('')
  }

  const startEdit = (task: TaskEntry) => {
    setEditing(task.index)
    setEditDraft(task.text)
  }

  const saveEdit = (event: FormEvent) => {
    event.preventDefault()
    if (!note || editing === null) return
    const text = editDraft.trim()
    if (!text) return
    onUpdate(updateTaskText(note.body, editing, text))
    setEditing(null)
  }

  const remove = () => {
    if (!note || editing === null) return
    onUpdate(removeTaskAt(note.body, editing))
    setEditing(null)
  }

  const toggle = (task: TaskEntry) => {
    if (note) onToggle(note.id, task.index)
  }

  return (
    <Mini
      title="Evden çıkış"
      accent={items.length ? `${done}/${items.length}` : 'liste'}
      delay={0.52}
    >
      <div className="hud-exit">
        <p className="hud-exit__date">Bugün · {dateLabel}</p>

        {items.length === 0 ? (
          <p className="hud-mini__empty">
            Henüz madde yok. Kendi çıkış listeni oluştur.
          </p>
        ) : (
          <ul className="hud-exit__list">
            {items.map((task) => (
              <li
                className="hud-exit__row"
                key={`${note?.id ?? 'new'}:${task.index}`}
              >
                {editing === task.index ? (
                  <form className="hud-exit__edit-form" onSubmit={saveEdit}>
                    <input
                      value={editDraft}
                      onChange={(event) => setEditDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') setEditing(null)
                      }}
                      aria-label={`${task.text} maddesini düzenle`}
                      maxLength={120}
                      autoFocus
                    />
                    <button type="submit" aria-label="Maddeyi kaydet">
                      ✓
                    </button>
                    <button
                      type="button"
                      aria-label="Düzenlemeyi iptal et"
                      onClick={() => setEditing(null)}
                    >
                      ×
                    </button>
                    <button
                      type="button"
                      className="is-danger"
                      onClick={remove}
                    >
                      Sil
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`hud-exit__toggle${task.done ? ' is-done' : ''}`}
                      onClick={() => toggle(task)}
                      aria-pressed={task.done}
                    >
                      <span
                        className="hud-exit__check"
                        aria-hidden="true"
                      >
                        {task.done ? '✓' : ''}
                      </span>
                      <span className="hud-exit__text">{task.text}</span>
                    </button>
                    <button
                      type="button"
                      className="hud-exit__edit"
                      aria-label={`${task.text} maddesini düzenle`}
                      title="Düzenle"
                      onClick={() => startEdit(task)}
                    >
                      ✎
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        <form className="hud-exit__add" onSubmit={add}>
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Çıkış maddesi ekle…"
            aria-label="Çıkış maddesi ekle"
            maxLength={120}
          />
          <button
            type="submit"
            aria-label="Maddeyi ekle"
            disabled={!draft.trim()}
          >
            +
          </button>
        </form>

        <footer className="hud-exit__foot">
          <span className="hud-exit__reset">
            Gün değişince işaretler sıfırlanır · {city.name} saatiyle
          </span>
          {note && (
            <button
              type="button"
              className="hud-exit__note"
              onClick={() => onOpen(note.id)}
            >
              Notu aç
            </button>
          )}
        </footer>
      </div>
    </Mini>
  )
}

function SystemStatusWidget({
  status,
  pending,
  weatherLive,
}: {
  status: SyncStatus
  pending: number
  weatherLive: boolean
}) {
  const [online, setOnline] = useState(() => navigator.onLine)

  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const supabase = status !== 'offline' && status !== 'error'
  const tones = status === 'saving' || status === 'syncing'

  const rows = [
    {
      label: 'Supabase bağlantısı',
      value: supabase ? 'Aktif' : 'Bağlantı yok',
      tone: supabase ? 'ok' : 'bad',
    },
    {
      label: 'Sistem',
      value: online ? 'Çevrimiçi' : 'Çevrimdışı',
      tone: online ? 'ok' : 'bad',
    },
    {
      label: 'Eşitleme',
      value: pending ? `${pending} bekliyor` : tones ? 'Sürüyor' : 'Temiz',
      tone: pending ? 'wait' : tones ? 'wait' : 'ok',
    },
    {
      label: 'Hava verisi',
      value: weatherLive ? 'Canlı' : 'Bekliyor',
      tone: weatherLive ? 'ok' : 'wait',
    },
  ] as const

  return (
    <Mini
      title="Sistem durumu"
      accent={supabase && online ? 'nominal' : 'dikkat'}
      delay={0.54}
    >
      <ul className="hud-status">
        {rows.map((row) => (
          <li key={row.label}>
            <span className={`hud-status__dot is-${row.tone}`} aria-hidden="true" />
            <span className="hud-status__label">{row.label}</span>
            <b>{row.value}</b>
          </li>
        ))}
      </ul>
    </Mini>
  )
}

const WORLD_CLOCKS_KEY = 'murekkep.hud.worldClocks.v1'
const WORLD_CLOCK_LIMIT = 3

function defaultClockSlots(city: City): string[] {
  const candidates = [city.id, 'newyork', 'tokyo']
  return candidates
    .filter((id, index) => candidates.indexOf(id) === index)
    .slice(0, WORLD_CLOCK_LIMIT)
}

function readClockSlots(): string[] | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(WORLD_CLOCKS_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const seen = new Set<string>()
    return Array.from({ length: WORLD_CLOCK_LIMIT }, (_, index) => {
      const value = parsed[index]
      if (
        typeof value !== 'string' ||
        !CITIES.some((item) => item.id === value) ||
        seen.has(value)
      ) {
        return ''
      }
      seen.add(value)
      return value
    })
  } catch {
    return null
  }
}

function saveClockSlots(slots: string[]) {
  try {
    window.localStorage.setItem(
      WORLD_CLOCKS_KEY,
      JSON.stringify(slots.slice(0, WORLD_CLOCK_LIMIT)),
    )
  } catch {
    // Private mode may refuse storage; the current session still works.
  }
}

function resetClockSlots() {
  try {
    window.localStorage.removeItem(WORLD_CLOCKS_KEY)
  } catch {
    // Ignore storage failures.
  }
}

function WorldClocksWidget({ city }: { city: City }) {
  const now = useNow()
  const [editing, setEditing] = useState(false)
  const [savedSlots, setSavedSlots] = useState<string[] | null>(() =>
    readClockSlots(),
  )

  const defaultSlots = defaultClockSlots(city)
  const slots = Array.from({ length: WORLD_CLOCK_LIMIT }, (_, index) =>
    savedSlots ? (savedSlots[index] ?? '') : (defaultSlots[index] ?? ''),
  )
  const clocks = slots
    .map((id) => CITIES.find((item) => item.id === id))
    .filter((item): item is City => Boolean(item))

  const updateClock = (index: number, id: string) => {
    const next = [...slots]
    if (
      id &&
      next.some((value, slotIndex) => slotIndex !== index && value === id)
    ) {
      return
    }
    next[index] = id
    setSavedSlots(next)
    saveClockSlots(next)
  }

  const resetClocks = () => {
    resetClockSlots()
    setSavedSlots(null)
    setEditing(false)
  }

  return (
    <Mini
      title="Dünya saatleri"
      accent={editing ? 'şehir seç' : clocks.length ? 'canlı' : 'boş'}
      delay={0.6}
    >
      <div className="hud-clocks">
        {editing ? (
          <>
            <div className="hud-clocks__editor">
              {slots.map((id, index) => (
                <select
                  key={index}
                  className="hud-clocks__select"
                  value={id}
                  aria-label={`${index + 1}. dünya saati şehri`}
                  onChange={(event) => updateClock(index, event.target.value)}
                >
                  <option value="">Şehir seç…</option>
                  {CITIES.map((option) => (
                    <option
                      key={option.id}
                      value={option.id}
                      disabled={slots.some(
                        (value, slotIndex) =>
                          slotIndex !== index && value === option.id,
                      )}
                    >
                      {option.name}
                    </option>
                  ))}
                </select>
              ))}
            </div>
            <div className="hud-clocks__actions">
              <button type="button" onClick={resetClocks}>
                Varsayılan
              </button>
              <button type="button" onClick={() => setEditing(false)}>
                Bitti
              </button>
            </div>
          </>
        ) : (
          <>
            {clocks.length === 0 ? (
              <p className="hud-mini__empty">
                Henüz şehir seçilmedi. Düzenle’den ekleyebilirsin.
              </p>
            ) : (
              <ul className="hud-clocks__list">
                {clocks.map((clock) => {
                  const time = formatterFor('tr-TR', {
                    timeZone: clock.tz,
                    hour: '2-digit',
                    minute: '2-digit',
                    hourCycle: 'h23',
                  }).format(now)
                  const dayKey = (tz: string) =>
                    formatterFor('en-CA', {
                      ...DAY_FIELDS,
                      timeZone: tz,
                    }).format(now)
                  const shift = Math.round(
                    (Date.parse(dayKey(clock.tz)) - Date.parse(dayKey(city.tz))) /
                      86_400_000,
                  )
                  return (
                    <li key={clock.id}>
                      <span>{clock.name}</span>
                      {shift !== 0 && (
                        <em>{shift > 0 ? `+${shift}` : shift} gün</em>
                      )}
                      <b>{time}</b>
                    </li>
                  )
                })}
              </ul>
            )}
            <button
              type="button"
              className="hud-clocks__edit"
              onClick={() => setEditing(true)}
            >
              Şehirleri düzenle
            </button>
          </>
        )}
      </div>
    </Mini>
  )
}

/* --------------------------------- clock --------------------------------- */

function HudClock({ name, city }: { name: string; city: City }) {
  const now = useNow()
  const local = zoneParts(now, city.tz)
  const minutes = two(Number(local.minute))
  const date = formatterFor('tr-TR', {
    timeZone: city.tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now)

  return (
    <>
      <p className="hud-caption">
        <span className="hud-caption__dot" aria-hidden="true" />
        {date} · {city.name}
      </p>
      <h1 className="hud-greeting">
        {greetingFor(local.hour)},<span> {name}</span>
      </h1>
      <div className="hud-clock" aria-live="off">
        <span className="hud-clock__hm">
          {two(local.hour)}
          <i aria-hidden="true">:</i>
          {minutes}
        </span>
        <span className="hud-clock__sec">{local.second}</span>
      </div>
    </>
  )
}


/* ----------------------------- draggable shell ---------------------------- */
function TimerWidget() {
  const timer = useTimer()
  const [customMinutes, setCustomMinutes] = useState(() => String(timer.minutes))
  const [customInvalid, setCustomInvalid] = useState(false)
  const total = timer.minutes * 60
  const progress = Math.min(
    1,
    Math.max(0, total ? (total - timer.remaining) / total : 0),
  )
  const radius = 41
  const circumference = 2 * Math.PI * radius
  const minutes = Math.floor(timer.remaining / 60)
  const seconds = timer.remaining % 60
  const paused = !timer.running && !timer.finished && timer.remaining < total
  const label = timer.ringing
    ? 'alarm'
    : timer.running
      ? 'çalışıyor'
      : timer.finished
        ? 'bitti'
        : paused
          ? 'duraklatıldı'
          : 'hazır'
  const accent = timer.ringing
    ? 'zil çalıyor'
    : timer.running
      ? 'devam ediyor'
      : timer.finished
        ? 'süre doldu'
        : `${timer.minutes} dk`

  const choosePreset = (preset: number) => {
    setCustomMinutes(String(preset))
    setCustomInvalid(false)
    selectTimerMinutes(preset)
  }

  const applyCustomMinutes = () => {
    const value = Number(customMinutes)
    if (
      !Number.isInteger(value) ||
      value < TIMER_MIN_MINUTES ||
      value > TIMER_MAX_MINUTES
    ) {
      setCustomInvalid(true)
      return
    }
    setCustomInvalid(false)
    selectTimerMinutes(value)
  }

  return (
    <Mini title="Zamanlayıcı" accent={accent} delay={0.3}>
      <div className={`hud-timer${timer.ringing ? ' is-ringing' : ''}`}>
        <div
          className="hud-timer__progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          aria-label="Zamanlayıcı ilerlemesi"
        >
          <span style={{ width: `${progress * 100}%` }} />
        </div>
        <div
          className="hud-timer__presets"
          role="group"
          aria-label="Süre seçimi"
        >
          {TIMER_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`hud-timer__preset${
                timer.minutes === preset ? ' is-active' : ''
              }`}
              aria-pressed={timer.minutes === preset}
              onClick={() => choosePreset(preset)}
            >
              {preset} dk
            </button>
          ))}
        </div>
        <div className="hud-timer__custom">
          <input
            type="number"
            inputMode="numeric"
            min={TIMER_MIN_MINUTES}
            max={TIMER_MAX_MINUTES}
            step={1}
            value={customMinutes}
            className={customInvalid ? 'is-invalid' : undefined}
            aria-invalid={customInvalid}
            aria-label="Özel süre (dakika)"
            title={`${TIMER_MIN_MINUTES}–${TIMER_MAX_MINUTES} dakika arasında bir süre gir`}
            placeholder="Özel dk"
            onChange={(event) => {
              setCustomMinutes(event.target.value)
              setCustomInvalid(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                applyCustomMinutes()
              }
            }}
          />
          <span>dk</span>
          <button
            type="button"
            onClick={applyCustomMinutes}
            aria-label="Özel süreyi ayarla"
          >
            Ayarla
          </button>
        </div>
        <div className="hud-pomodoro">
          <div className="hud-pomodoro__ring">
            <svg viewBox="0 0 96 96" aria-hidden="true">
              <circle
                className="hud-pomodoro__track"
                cx="48"
                cy="48"
                r={radius}
              />
              <circle
                className="hud-pomodoro__fill"
                cx="48"
                cy="48"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - progress)}
              />
            </svg>
            <div className="hud-pomodoro__time">
              <strong>
                {two(minutes)}:{two(seconds)}
              </strong>
              <small>{label}</small>
            </div>
          </div>
          <div className="hud-pomodoro__actions">
            <button type="button" onClick={toggleTimer}>
              {timer.running
                ? 'Durdur'
                : timer.finished
                  ? 'Yeniden başlat'
                  : paused
                    ? 'Devam et'
                    : 'Başlat'}
            </button>
            <button
              type="button"
              onClick={timer.ringing ? silenceTimer : resetTimer}
            >
              {timer.ringing ? 'Sesi kes' : 'Sıfırla'}
            </button>
          </div>
        </div>
      </div>
    </Mini>
  )
}

export {
  FoldersWidget,
  MissionWidget,
  MiniCalendarWidget,
  TodayWidget,
  QuickTasksWidget,
  ExitChecklistWidget,
  SystemStatusWidget,
  WorldClocksWidget,
  TimerWidget,
  HudClock,
}
