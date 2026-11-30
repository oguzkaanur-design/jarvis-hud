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
import { noteTasks } from '../../taskList'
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
} from '../../timer'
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
            holiday ? `${holiday.name} · ${holiday.german}` : '',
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
                <span className="sr-only"> {holiday.name}</span>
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

function TodayAgendaWidget({ city }: { city: City }) {
  const [day, setDay] = useState(() => zonedDayKey(city.tz))
  const [data, setData] = useState<AgendaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [setupError, setSetupError] = useState('')
  const requestSeq = useRef(0)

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
    const timer = window.setInterval(
      () => void refresh(true),
      5 * 60 * 1000,
    )
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    setDay((current) => {
      const next = zonedDayKey(city.tz)
      return current === next ? current : next
    })
    const timer = window.setInterval(() => {
      const next = zonedDayKey(city.tz)
      setDay((current) => (current === next ? current : next))
    }, 60 * 1000)
    return () => window.clearInterval(timer)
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
  const showSetup = !loading && (!configured || editing)
  const dateLabel = formatterFor('tr-TR', {
    timeZone: city.tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date())
  const source = agendaSource(data?.source ?? null)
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

  return (
    <Mini
      title="Bugün"
      accent={configured ? `${data?.events.length ?? 0} etkinlik` : 'ajanda'}
      delay={0.45}
    >
      <div className="hud-agenda">
        <p className="hud-agenda__date">
          {dateLabel}
          {configured ? ` · ${source}` : ''}
        </p>

        {!data && loading && <HudSkeleton lines={3} />}

        {showSetup && setup}

        {configured && !editing && data && (
          <>
            {data.events.length === 0 ? (
              <p className="hud-mini__empty">
                Bugün etkinlik yok.
                {data.stale ? ' Son veri gösteriliyor.' : ''}
              </p>
            ) : (
              <ul className="hud-agenda__list">
                {data.events.slice(0, 4).map((event) => (
                  <li className="hud-agenda__item" key={event.id}>
                    <span className="hud-agenda__time">
                      {agendaTime(event)}
                    </span>
                    <span className="hud-agenda__text">
                      <strong title={event.title}>{event.title}</strong>
                      {event.location && (
                        <small title={event.location}>{event.location}</small>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {error && (
              <p className="hud-agenda__error">
                {error}
                {data.stale ? ' · son veri' : ''}
              </p>
            )}
            {data.events.length > 4 && (
              <p className="hud-agenda__more">
                +{data.events.length - 4} etkinlik daha
              </p>
            )}
            <footer className="hud-agenda__foot">
              <span>{source}</span>
              <div className="hud-agenda__actions">
                <button
                  type="button"
                  onClick={() => void refresh(false, true)}
                >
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
            </footer>
            {setupError && (
              <p className="hud-agenda__error">{setupError}</p>
            )}
          </>
        )}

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
  TodayAgendaWidget,
  QuickTasksWidget,
  SystemStatusWidget,
  WorldClocksWidget,
  TimerWidget,
  HudClock,
}
