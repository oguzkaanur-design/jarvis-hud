/**
 * Jarvis Komuta Merkezi (HUD)
 * ---------------------------------------------------------------------------
 * The shell is no longer "sidebar + content". It is a cockpit:
 *
 *   · A floating glass dock at the bottom is the only navigation.
 *   · The centre of the screen is a live instrument: greeting, ticking clock,
 *     weather and counters.
 *   · Draggable widgets sit in a board beside the instrument; notes live
 *     in the library, never as cards on the home screen.
 *
 * Everything here is presentation. Notes, folders and sync come from the
 * existing store through props — no Supabase code is touched.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode, RefObject } from 'react'
import {
  AnimatePresence,
  motion,
  useDragControls,
  useMotionValue,
  useSpring,
} from 'motion/react'
import {
  AiChatWidget,
  FeedWidget,
  HomeWidget,
  MarketsWidget,
  SystemPulseWidget,
} from './HudWidgets'
import type { AuthUser, Note } from '../../shared/types'
import type { SyncStatus } from '../useNotes'
import { CITIES, type City } from '../cities'
import { WeatherModal } from '../WeatherModal'
import { rounded, useWeather, weatherLook, weekdayShort } from '../weather'
import { HudAtmosphere } from './HudAtmosphere'
import { noteTasks } from '../taskList'
import {
  deleteAgendaFeed,
  loadAgenda,
  saveAgendaFeed,
  type AgendaEvent,
  type AgendaResponse,
} from '../agenda'
import { CalendarModal } from '../CalendarModal'
import {
  CALENDAR_REMINDERS_CHANGED,
  readCalendarReminders,
  type CalendarReminder,
} from '../calendarReminders'
import { bavarianHolidayMap, calendarDayKey } from '../holidays'
import {
  resetTimer,
  selectTimerMinutes,
  silenceTimer,
  TIMER_MAX_MINUTES,
  TIMER_MIN_MINUTES,
  TIMER_PRESETS,
  toggleTimer,
  useTimer,
} from '../timer'

/* ------------------------------- helpers -------------------------------- */

const SPRING = { type: 'spring', stiffness: 150, damping: 20, mass: 0.9 } as const
const RISE = { type: 'spring', stiffness: 120, damping: 18, mass: 0.9 } as const

/** Hour / minute / second in the chosen city, whatever the system zone is. */
function zoneParts(
  date: Date,
  tz: string,
): {
  hour: number
  minute: string
  second: string
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '00'
  return {
    hour: Number(pick('hour')),
    minute: pick('minute'),
    second: pick('second'),
  }
}

function firstName(user: AuthUser): string {
  const raw = (user.name || user.email.split('@')[0] || 'Gezgin').trim()
  const word = raw.split(/[\s._-]+/)[0] || 'Gezgin'
  // A handle like "gezginler78" should greet as "Gezginler".
  const clean = word.replace(/\d+$/, '') || word
  return clean.charAt(0).toLocaleUpperCase('tr-TR') + clean.slice(1)
}

function greetingFor(hour: number): string {
  if (hour < 6) return 'İyi geceler'
  if (hour < 12) return 'Günaydın'
  if (hour < 18) return 'İyi günler'
  return 'İyi akşamlar'
}

const two = (value: number) => String(value).padStart(2, '0')

/* -------------------------------- widgets -------------------------------- */

function FoldersWidget({
  notebooks,
  total,
  onLibrary,
}: {
  notebooks: [string, number][]
  total: number
  onLibrary: () => void
}) {
  return (
    <motion.button
      type="button"
      className="hud-widget hud-widget--folders"
      initial={{ opacity: 0, y: 46, scale: 0.96 }}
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
  return (
    <motion.div
      className="hud-widget hud-widget--mission"
      initial={{ opacity: 0, y: 46, scale: 0.96 }}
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
  const interactive = Boolean(onOpen)
  return (
    <motion.article
      className="hud-mini"
      initial={{ opacity: 0, y: 48, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...RISE, delay }}
      whileHover={{ y: -4 }}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? `${title} — aç` : undefined}
      onClick={onOpen}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen?.()
              }
            }
          : undefined
      }
    >
      <span className="hud-widget__shine" aria-hidden="true" />
      <header className="hud-mini__head">
        <span className="hud-mini__title">{title}</span>
        <span className="hud-mini__accent">{accent}</span>
      </header>
      {children}
    </motion.article>
  )
}

/** Today's date in the chosen city, as calendar fields (month is 1-12). */
function zonedToday(tz: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: pick('year'), month: pick('month'), day: pick('day') }
}

function zonedDayKey(tz: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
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
  const monthLabel = new Intl.DateTimeFormat('tr-TR', {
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
              {reminderCount > 0 && (
                <span className="hud-cal__mark" aria-hidden="true" />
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
  const dateLabel = new Intl.DateTimeFormat('tr-TR', {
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

        {!data && loading && (
          <p className="hud-mini__empty">Ajanda yükleniyor…</p>
        )}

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
  const [now, setNow] = useState(() => new Date())
  const [editing, setEditing] = useState(false)
  const [savedSlots, setSavedSlots] = useState<string[] | null>(() =>
    readClockSlots(),
  )

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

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
                  const time = new Intl.DateTimeFormat('tr-TR', {
                    timeZone: clock.tz,
                    hour: '2-digit',
                    minute: '2-digit',
                    hourCycle: 'h23',
                  }).format(now)
                  const dayKey = (tz: string) =>
                    new Intl.DateTimeFormat('en-CA', {
                      timeZone: tz,
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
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
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const local = zoneParts(now, city.tz)
  const minutes = two(Number(local.minute))
  const date = new Intl.DateTimeFormat('tr-TR', {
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

const LAYOUT_KEY = 'murekkep.hud.widgets.v1'
const SIZE_KEY = 'murekkep.hud.widgets.sizes.v1'
const ENABLED_KEY = 'murekkep.hud.widgets.enabled.v1'

type WidgetPosition = { x: number; y: number }

const WIDGET_IDS = [
  'ai',
  'markets',
  'system',
  'feed',
  'home',
  'pomodoro',
  'folders',
  'mission',
  'calendar',
  'agenda',
  'tasks',
  'status',
  'clocks',
] as const

type WidgetId = (typeof WIDGET_IDS)[number]

const WIDGET_CATALOG: { id: WidgetId; title: string; hint: string }[] = [
  { id: 'ai', title: 'Jarvis AI', hint: 'Hava, takvim ve notlar hakkında sohbet' },
  { id: 'markets', title: 'Piyasalar', hint: 'Döviz, BTC ve ETH fiyatları' },
  { id: 'system', title: 'Sistem & pil', hint: 'CPU, RAM, disk ve pil durumu' },
  { id: 'feed', title: 'Haber akışı', hint: 'RSS blogları ve haber siteleri' },
  { id: 'home', title: 'Akıllı ev', hint: 'Tapo veya Home Assistant ışıkları' },
  { id: 'pomodoro', title: 'Zamanlayıcı', hint: 'Pomodoro ve geri sayım' },
  { id: 'folders', title: 'Defterler', hint: 'Not defteri dağılımı' },
  { id: 'mission', title: 'Görev özeti', hint: 'Açık görev ve arşiv sayıları' },
  { id: 'calendar', title: 'Takvim', hint: 'Ay görünümü' },
  { id: 'agenda', title: 'Bugünün ajandası', hint: 'Google/Outlook etkinlikleri' },
  { id: 'tasks', title: 'Hızlı görevler', hint: 'Notlardaki görevler' },
  { id: 'status', title: 'Bağlantı durumu', hint: 'Supabase, hava ve eşitleme' },
  { id: 'clocks', title: 'Dünya saatleri', hint: 'Üç şehirde yerel saat' },
]

const DEFAULT_WIDGETS: WidgetId[] = [
  'ai',
  'markets',
  'system',
  'feed',
  'home',
  'pomodoro',
  'folders',
  'mission',
  'calendar',
  'agenda',
  'tasks',
  'status',
  'clocks',
]

function readEnabled(): WidgetId[] {
  if (typeof window === 'undefined') return DEFAULT_WIDGETS
  try {
    const raw = window.localStorage.getItem(ENABLED_KEY)
    if (!raw) return DEFAULT_WIDGETS
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_WIDGETS
    const seen = new Set<WidgetId>()
    const next: WidgetId[] = []
    for (const value of parsed) {
      if (
        typeof value === 'string' &&
        (WIDGET_IDS as readonly string[]).includes(value) &&
        !seen.has(value as WidgetId)
      ) {
        seen.add(value as WidgetId)
        next.push(value as WidgetId)
      }
    }
    return next
  } catch {
    return DEFAULT_WIDGETS
  }
}

function saveEnabled(ids: WidgetId[]) {
  try {
    window.localStorage.setItem(ENABLED_KEY, JSON.stringify(ids))
  } catch {
    // The current session keeps working without storage.
  }
}

function readPositions(): Record<string, WidgetPosition> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(LAYOUT_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const next: Record<string, WidgetPosition> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const point = value as { x?: unknown; y?: unknown }
      if (
        typeof point.x === 'number' &&
        typeof point.y === 'number' &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.y)
      ) {
        next[id] = {
          x: Math.max(-2400, Math.min(2400, point.x)),
          y: Math.max(-2400, Math.min(2400, point.y)),
        }
      }
    }
    return next
  } catch {
    return {}
  }
}

function savePositions(positions: Record<string, WidgetPosition>) {
  try {
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(positions))
  } catch {
    // The layout is a convenience; private mode may refuse storage.
  }
}

function readSizes(): Record<string, boolean> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(SIZE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const next: Record<string, boolean> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value === true) next[id] = true
    }
    return next
  } catch {
    return {}
  }
}

function saveSizes(sizes: Record<string, boolean>) {
  try {
    window.localStorage.setItem(SIZE_KEY, JSON.stringify(sizes))
  } catch {
    // Private mode may refuse storage; the current session still works.
  }
}

function WidgetDrag({
  id,
  boardRef,
  position,
  onMove,
  expanded,
  onToggleSize,
  onRemove,
  children,
}: {
  id: string
  boardRef: RefObject<HTMLDivElement | null>
  position: WidgetPosition
  onMove: (id: string, x: number, y: number) => void
  expanded: boolean
  onToggleSize: (id: string) => void
  onRemove?: () => void
  children: ReactNode
}) {
  const controls = useDragControls()
  const x = useMotionValue(position.x)
  const y = useMotionValue(position.y)

  useEffect(() => {
    x.set(position.x)
    y.set(position.y)
  }, [position.x, position.y, x, y])

  return (
    <motion.div
      className={`hud-dragwrap${expanded ? ' is-expanded' : ''}`}
      drag
      dragControls={controls}
      dragListener={false}
      dragConstraints={boardRef}
      dragElastic={0.04}
      dragMomentum={false}
      onDragEnd={() => onMove(id, x.get(), y.get())}
      style={{ x, y }}
      whileDrag={{ zIndex: 40, scale: 1.02 }}
      transition={SPRING}
    >
      <button
        type="button"
        className="hud-dragwrap__grip"
        aria-label="Widget'ı taşımak için sürükle"
        title="Taşımak için sürükle"
        onPointerDown={(event) => controls.start(event)}
      >
        <span aria-hidden="true">⠿</span>
      </button>
      <button
        type="button"
        className="hud-dragwrap__resize"
        aria-label={expanded ? 'Widget\u2019ı küçült' : 'Widget\u2019ı büyüt'}
        aria-pressed={expanded}
        title={expanded ? 'Küçült' : 'Büyüt'}
        onClick={() => onToggleSize(id)}
      >
        {expanded ? 'Küçült' : 'Büyüt'}
      </button>
      {onRemove && (
        <button
          type="button"
          className="hud-dragwrap__remove"
          aria-label="Widget'ı kokpitten kaldır"
          title="Kaldır"
          onClick={onRemove}
        >
          ×
        </button>
      )}
      {children}
    </motion.div>
  )
}

/* -------------------------------- timer ---------------------------------- */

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

/* ---------------------------------- HUD ---------------------------------- */

export function HudHome({
  user,
  taskNotes,
  total,
  counts,
  notebooks,
  status,
  pending,
  onNew,
  onLibrary,
  onSearch,
  onCommands,
  calendarOpen,
  onOpenCalendar,
  onCloseCalendar,
  onToggleTask,
  onAddTask,
  gmailUrl,
  outlookUrl,
  calendarUrl,
  driveUrl,
  city,
}: {
  user: AuthUser
  taskNotes: Note[]
  total: number
  counts: Record<string, number>
  notebooks: [string, number][]
  status: SyncStatus
  pending: number
  onNew: () => void
  onLibrary: () => void
  onSearch: () => void
  onCommands: () => void
  calendarOpen: boolean
  onOpenCalendar: () => void
  onCloseCalendar: () => void
  onToggleTask: (noteId: string, index: number) => void
  onAddTask: (text: string) => void
  gmailUrl: string
  outlookUrl: string
  calendarUrl: string
  driveUrl: string
  city: City
}) {
  const {
    data: weather,
    failed: weatherFailed,
    refreshing: weatherRefreshing,
    refresh: refreshWeather,
  } = useWeather(city)
  const boardRef = useRef<HTMLDivElement | null>(null)
  const hudRef = useRef<HTMLDivElement | null>(null)
  const [positions, setPositions] = useState<Record<string, WidgetPosition>>(
    () => readPositions(),
  )
  const [sizes, setSizes] = useState<Record<string, boolean>>(() => readSizes())
  const [enabled, setEnabled] = useState<WidgetId[]>(readEnabled)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [weatherOpen, setWeatherOpen] = useState(false)
  const tiltX = useSpring(0, { stiffness: 120, damping: 18, mass: 0.7 })
  const tiltY = useSpring(0, { stiffness: 120, damping: 18, mass: 0.7 })
    const canTilt = useMemo(
    () =>
      window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )
  // Backdrop blur and orbit motion are cheap when the page is still, but
  // expensive over a moving canvas on a 120/144 Hz phone. A coarse pointer
  // keeps the flat, opaque card surfaces for the whole session: restoring the
  // glass after a scroll re-rasters every card in one burst just as the finger
  // lifts, which is the hitch the delayed restore could not remove. Pointer
  // devices keep the glass look and only drop it while the HUD moves.
  //
  // The class is armed from touchstart / wheel before the first scrolled frame
  // instead of waiting for the scroll event, and released once the surface has
  // been quiet for a moment. Rewriting an unchanged class would invalidate
  // style on every scroll frame, so only the transition touches it.
  useEffect(() => {
    const hud = hudRef.current
    if (!hud) return
    const touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches
    const quiet = touch ? 220 : 150
    const prearm = touch ? 220 : 130
    let timer = 0
    const hold = (settleMs: number) => {
      window.clearTimeout(timer)
      if (!hud.classList.contains('is-scrolling'))
        hud.classList.add('is-scrolling')
      timer = window.setTimeout(() => {
        hud.classList.remove('is-scrolling')
      }, settleMs)
    }
    const onArm = () => hold(prearm)
    const onScroll = () => hold(quiet)
    hud.addEventListener('touchstart', onArm, { passive: true })
    hud.addEventListener('wheel', onArm, { passive: true })
    hud.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      hud.removeEventListener('touchstart', onArm)
      hud.removeEventListener('wheel', onArm)
      hud.removeEventListener('scroll', onScroll)
      window.clearTimeout(timer)
      hud.classList.remove('is-scrolling')
    }
  }, [])

  const moveWidget = (id: string, x: number, y: number) => {
    setPositions((current) => {
      const next = { ...current, [id]: { x, y } }
      savePositions(next)
      return next
    })
  }

  const toggleWidgetSize = (id: string) => {
    const expanding = !sizes[id]
    setSizes((current) => {
      const next = { ...current }
      if (next[id]) delete next[id]
      else next[id] = true
      saveSizes(next)
      return next
    })
    // Only expansion needs a natural grid slot: a previous drag offset could
    // make the larger card overlap its neighbours. Shrinking keeps the slot.
    if (expanding) {
      setPositions((current) => {
        if (!(id in current)) return current
        const next = { ...current }
        delete next[id]
        savePositions(next)
        return next
      })
    }
  }

  const resetLayout = () => {
    setPositions({})
    setSizes({})
    setEnabled(DEFAULT_WIDGETS)
    savePositions({})
    saveSizes({})
    saveEnabled(DEFAULT_WIDGETS)
  }

  const addWidget = (id: WidgetId) => {
    setEnabled((current) => {
      if (current.includes(id)) return current
      const next = [...current, id]
      saveEnabled(next)
      return next
    })
  }

  const removeWidget = (id: WidgetId) => {
    setEnabled((current) => {
      const next = current.filter((item) => item !== id)
      saveEnabled(next)
      return next
    })
  }

  const position = (id: string) => positions[id] ?? { x: 0, y: 0 }
  const sizeProps = (id: string) => ({
    expanded: Boolean(sizes[id]),
    onToggleSize: toggleWidgetSize,
  })

  const widgetViews: Record<WidgetId, ReactNode> = {
    ai: <AiChatWidget city={city} weather={weather} />,
    markets: <MarketsWidget />,
    system: <SystemPulseWidget />,
    feed: <FeedWidget />,
    home: <HomeWidget />,
    pomodoro: <TimerWidget />,
    folders: (
      <FoldersWidget notebooks={notebooks} total={total} onLibrary={onLibrary} />
    ),
    mission: (
      <MissionWidget counts={counts} onSearch={onSearch} onLibrary={onLibrary} />
    ),
    calendar: <MiniCalendarWidget city={city} onOpen={onOpenCalendar} />,
    agenda: <TodayAgendaWidget city={city} />,
    tasks: (
      <QuickTasksWidget
        notes={taskNotes}
        onToggle={onToggleTask}
        onAdd={onAddTask}
      />
    ),
    status: (
      <SystemStatusWidget
        status={status}
        pending={pending}
        weatherLive={Boolean(weather)}
      />
    ),
    clocks: <WorldClocksWidget city={city} />,
  }

  return (
    <div className="hud" ref={hudRef}>
      <HudAtmosphere
        weatherCode={weather?.current.weatherCode ?? -1}
        isDay={weather?.current.isDay ?? false}
      />
      <div className="hud__stage">
        <motion.section
          className="hud-core"
          initial={{ opacity: 0, y: 30, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ ...SPRING, delay: 0.05 }}
          style={
            canTilt
              ? { rotateX: tiltX, rotateY: tiltY, transformPerspective: 1200 }
              : undefined
          }
          onPointerMove={
            canTilt
              ? (event) => {
                  const box = event.currentTarget.getBoundingClientRect()
                  if (!box.width || !box.height) return
                  tiltY.set(((event.clientX - box.left) / box.width - 0.5) * 4)
                  tiltX.set(((event.clientY - box.top) / box.height - 0.5) * -3)
                }
              : undefined
          }
          onPointerLeave={
            canTilt
              ? () => {
                  tiltX.set(0)
                  tiltY.set(0)
                }
              : undefined
          }
        >
          <span className="hud-core__aura" aria-hidden="true" />
          <span className="hud-orbit" aria-hidden="true">
            <span className="hud-orbit__ring hud-orbit__ring--outer">
              <span className="hud-orbit__satellite" />
            </span>
            <span className="hud-orbit__ring hud-orbit__ring--inner">
              <span className="hud-orbit__satellite hud-orbit__satellite--alt" />
            </span>
            <span className="hud-orbit__cross" />
          </span>
          <HudClock name={firstName(user)} city={city} />

          <div className="hud-panels">
            <div className="hud-panel hud-panel--weather hud-weather">
              <button
                type="button"
                className="hud-weather__open"
                onClick={() => setWeatherOpen(true)}
                aria-haspopup="dialog"
                aria-label="Detaylı hava durumu ve 7 günlük tahmin"
              >
                <span className="hud-weather__now">
                  <span className="hud-panel__glyph" aria-hidden="true">
                    {weather
                      ? weatherLook(weather.current.weatherCode, weather.current.isDay).glyph
                      : '◌'}
                  </span>
                  <span className="hud-weather__reading">
                    <strong>
                      {weather ? `${rounded(weather.current.temperature)}°` : '—°'}
                      <small>{weather ? 'C' : ''}</small>
                    </strong>
                    <span className="hud-weather__condition">
                      {weather
                        ? `${weatherLook(weather.current.weatherCode, weather.current.isDay).label} · ${rounded(weather.current.windSpeed)} km/sa`
                        : weatherFailed
                          ? 'Hava durumu alınamadı'
                          : 'Hava durumu yükleniyor'}
                    </span>
                    {weather?.daily[0] && (
                      <span className="hud-weather__range">
                        Bugün ↑ {rounded(weather.daily[0].max)}° · ↓{' '}
                        {rounded(weather.daily[0].min)}°
                      </span>
                    )}
                  </span>
                </span>

                {weather && (
                  <span className="hud-weather__week" aria-label="7 günlük tahmin">
                    {weather.daily.slice(0, 7).map((day, index) => {
                      const look = weatherLook(day.weatherCode)
                      return (
                        <span
                          className={
                            index === 0
                              ? 'hud-weather__day is-today'
                              : 'hud-weather__day'
                          }
                          key={day.date}
                        >
                          <em>{index === 0 ? 'Bugün' : weekdayShort(day.date, city.tz)}</em>
                          <span
                            className={`hud-weather__glyph is-${look.tone}`}
                            aria-hidden="true"
                          >
                            {look.glyph}
                          </span>
                          <b>{rounded(day.max)}°</b>
                          <small>{rounded(day.min)}°</small>
                        </span>
                      )
                    })}
                  </span>
                )}

              </button>

              <div className="hud-weather__foot">
                <span className="hud-weather__hint">
                  {weatherFailed
                    ? weather
                      ? 'Güncelleme başarısız'
                      : 'Veri alınamadı'
                    : weather
                      ? '7 günlük tahmin ve detay ↗'
                      : 'Yükleniyor…'}
                </span>
                {weatherFailed && (
                  <button
                    type="button"
                    className="hud-weather__retry"
                    onClick={refreshWeather}
                    disabled={weatherRefreshing}
                    aria-label="Hava durumunu yeniden dene"
                  >
                    {weatherRefreshing ? 'Deneniyor…' : 'Yenile ↻'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="hud-actions">
            <motion.button
              type="button"
              className="hud-btn hud-btn--primary"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={onNew}
            >
              <span aria-hidden="true">＋</span> Yeni not
            </motion.button>
            <motion.button
              type="button"
              className="hud-btn"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={onSearch}
            >
              Ara
            </motion.button>
            <motion.button
              type="button"
              className="hud-btn"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={onLibrary}
            >
              Kitaplık
            </motion.button>
            <motion.button
              type="button"
              className="hud-btn hud-btn--command"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={onCommands}
              title="Komut paleti (Ctrl/⌘+K)"
              aria-keyshortcuts="Control+K Meta+K"
            >
              <span aria-hidden="true">⌘</span> Komutlar <kbd>K</kbd>
            </motion.button>
          </div>

          <div className="hud-mail">
            <p className="hud-mail__title">Postalar</p>
            <div className="hud-mail__row">
              <motion.a
                className="hud-mail__card"
                href={gmailUrl}
                target="_blank"
                rel="noopener noreferrer"
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.98 }}
              >
                <span className="hud-mail__glyph" aria-hidden="true">
                  ✉
                </span>
                <span className="hud-mail__body">
                  <strong>Gmail</strong>
                  <small>Gelen kutusu</small>
                </span>
                <span className="hud-mail__go" aria-hidden="true">
                  ↗
                </span>
              </motion.a>

              <motion.a
                className="hud-mail__card"
                href={outlookUrl}
                target="_blank"
                rel="noopener noreferrer"
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.98 }}
              >
                <span className="hud-mail__glyph" aria-hidden="true">
                  ✉
                </span>
                <span className="hud-mail__body">
                  <strong>Outlook</strong>
                  <small>Gelen kutusu</small>
                </span>
                <span className="hud-mail__go" aria-hidden="true">
                  ↗
                </span>
              </motion.a>
            </div>
          </div>

          <div className="hud-quick">
            <p className="hud-quick__title">Hızlı erişim</p>
            <div className="hud-quick__row">
              <motion.button
                type="button"
                className="hud-quick__card"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
                onClick={onLibrary}
              >
                <span aria-hidden="true">▤</span> Notlar
              </motion.button>
              <motion.button
                type="button"
                className="hud-quick__card"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
                onClick={onNew}
              >
                <span aria-hidden="true">＋</span> Yeni
              </motion.button>
              <motion.a
                className="hud-quick__card"
                href={calendarUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Takvimi harici olarak yeni sekmede aç"
                aria-label="Takvimi harici olarak aç"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
              >
                <span aria-hidden="true">▦</span> Takvim
              </motion.a>
              <motion.a
                className="hud-quick__card"
                href={driveUrl}
                target="_blank"
                rel="noopener noreferrer"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
              >
                <span aria-hidden="true">▣</span> Drive
              </motion.a>
            </div>
          </div>

          <p className="hud-sync" data-status={status}>
            <span aria-hidden="true" />
            {status === 'syncing'
              ? 'Senkronize ediliyor…'
              : status === 'error'
                ? 'Bağlantı hatası'
                : pending > 0
                  ? `${pending} değişiklik bekliyor`
                  : 'Senkron'}
          </p>
        </motion.section>

        <section className="hud-board" aria-label="Kokpit widget'ları">
          <header className="hud-board__head">
            <div>
              <p className="hud-board__eyebrow">Kokpit</p>
              <h2 className="hud-board__title">Widget'lar</h2>
            </div>
            <div className="hud-board__tools">
              <button
                type="button"
                className="hud-board__add"
                aria-expanded={pickerOpen}
                onClick={() => setPickerOpen((open) => !open)}
              >
                + Widget ekle
              </button>
              <button
                type="button"
                className="hud-board__reset"
                onClick={resetLayout}
                title="Widget konumlarını, boyutlarını ve listesini sıfırla"
              >
                Sıfırla
              </button>
            </div>
          </header>

          <AnimatePresence initial={false}>
            {pickerOpen && (
              <motion.div
                className="hud-widget-picker"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
              >
                <p className="hud-widget-picker__head">
                  <strong>Kokpite ekle</strong>
                  <button type="button" onClick={() => setPickerOpen(false)}>
                    Kapat
                  </button>
                </p>
                <ul>
                  {WIDGET_CATALOG.filter(
                    (item) => !enabled.includes(item.id),
                  ).map((item) => (
                    <li key={item.id}>
                      <button type="button" onClick={() => addWidget(item.id)}>
                        <strong>{item.title}</strong>
                        <small>{item.hint}</small>
                        <span aria-hidden="true">+</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {WIDGET_CATALOG.every((item) => enabled.includes(item.id)) && (
                  <p className="hud-mini__empty">Tüm widget'lar kokpitte.</p>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="hud-board__grid" ref={boardRef}>
            {enabled.map((id) => (
              <WidgetDrag
                key={id}
                id={id}
                boardRef={boardRef}
                position={position(id)}
                onMove={moveWidget}
                onRemove={() => removeWidget(id)}
                {...sizeProps(id)}
              >
                {widgetViews[id]}
              </WidgetDrag>
            ))}
            {enabled.length === 0 && (
              <p className="hud-board__empty">
                Kokpit boş. “Widget ekle” ile bir kart seç.
              </p>
            )}
          </div>
        </section>
      </div>
      {calendarOpen && (
        <CalendarModal
          city={city}
          onClose={onCloseCalendar}
        />
      )}
      {weatherOpen && (
        <WeatherModal
          city={city}
          weather={weather}
          failed={weatherFailed}
          refreshing={weatherRefreshing}
          onRetry={refreshWeather}
          onClose={() => setWeatherOpen(false)}
        />
      )}
    </div>
  )
}

/* ------------------------------ Metis modal ------------------------------ */

/** Glass "coming soon" dialog for the Metis Suite modules. */
export function MetisSoon({
  module,
  onClose,
}: {
  module: string | null
  onClose: () => void
}) {
  useEffect(() => {
    if (!module) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [module, onClose])

  // Rendered conditionally (no exit phase) so closing never depends on an
  // animation frame that a backgrounded window would never deliver.
  if (!module) return null

  return (
        <motion.div
          className="metis-layer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          onClick={onClose}
        >
          <motion.div
            className="metis-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="metis-title"
            initial={{ opacity: 0, scale: 0.9, y: 26 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(event) => event.stopPropagation()}
          >
            <span className="metis-modal__glow" aria-hidden="true" />
            <span className="metis-modal__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                {module === 'E-posta' ? ICONS.mail : ICONS.calendar}
              </svg>
            </span>
            <p className="metis-modal__eyebrow">Metis Suite · {module}</p>
            <h2 id="metis-title">Bağlantı hazırlanıyor…</h2>
            <p className="metis-modal__body">
              {module === 'E-posta'
                ? 'Metis Suite bağlandığında gelen kutun bu panelde, notlarının yanında olacak.'
                : 'Metis Suite bağlandığında randevuların ve hatırlatıcıların bu panelde görünecek.'}
            </p>
            <span className="metis-modal__badge">Çok Yakında</span>
            <button
              type="button"
              className="metis-modal__close"
              onClick={onClose}
            >
              Kapat
            </button>
          </motion.div>
        </motion.div>
  )
}

/* ---------------------------------- dock --------------------------------- */

const ICONS: Record<string, ReactNode> = {
  home: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M10 20v-5.5h4V20" />
    </>
  ),
  notes: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="3" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  outlook: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M3.5 6.5 12 13l8.5-6.5" />
      <circle cx="7.5" cy="13.5" r="1.8" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="3" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
    </>
  ),
  drive: (
    <>
      <path d="M7 18h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5-1.6A4.4 4.4 0 0 0 7 18Z" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7" />
    </>
  ),
  sync: (
    <>
      <path d="M4 12a8 8 0 0 1 16 0" />
      <path d="M7.5 15a4.5 4.5 0 0 1 9 0" />
      <circle cx="12" cy="18.5" r="1" />
    </>
  ),
  power: (
    <>
      <path d="M12 3v8" />
      <path d="M6.5 6a8 8 0 1 0 11 0" />
    </>
  ),
}

function DockIcon({
  label,
  icon,
  onClick,
  href,
  active,
  dot,
}: {
  label: string
  icon: keyof typeof ICONS
  onClick?: () => void
  href?: string
  active?: boolean
  dot?: boolean
}) {
  const body = (
    <>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {ICONS[icon]}
      </svg>
      <span className="hud-dock__label">{label}</span>
      {dot && <span className="hud-dock__dot" aria-hidden="true" />}
    </>
  )

  return (
    <motion.div
      className="hud-dock__item"
      whileHover={{ y: -9, scale: 1.22 }}
      whileTap={{ scale: 0.94 }}
      transition={{ type: 'spring', stiffness: 420, damping: 22 }}
    >
      {href ? (
        <a
          className="hud-dock__btn"
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={label}
          title={label}
        >
          {body}
        </a>
      ) : (
        <button
          type="button"
          className={`hud-dock__btn${active ? ' is-active' : ''}`}
          onClick={onClick}
          aria-label={label}
          title={label}
          aria-pressed={active}
        >
          {body}
        </button>
      )}
    </motion.div>
  )
}

export function HudDock({
  user,
  libraryOpen,
  editing,
  status,
  pending,
  onHome,
  onLibrary,
  onNew,
  onSearch,
  onSettings,
  onSync,
  onCalendar,
  driveUrl,
  onSignOut,
}: {
  user: AuthUser
  libraryOpen: boolean
  editing: boolean
  status: SyncStatus
  pending: number
  onHome: () => void
  onLibrary: () => void
  onNew: () => void
  onSearch: () => void
  onSettings: () => void
  onSync: () => void
  onCalendar: () => void
  driveUrl: string
  onSignOut: () => Promise<void>
}) {
  const [accountOpen, setAccountOpen] = useState(false)
  const accountRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!accountOpen) return
    const close = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) {
        setAccountOpen(false)
      }
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [accountOpen])

  const initials = (user.name || user.email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase('tr-TR'))
    .join('')

  const offline = status === 'offline' || status === 'error'

  return (
    <motion.nav
      className="hud-dock"
      aria-label="Jarvis navigasyonu"
      initial={{ y: 90, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 170, damping: 20, delay: 0.12 }}
    >
      <DockIcon label="Komuta" icon="home" onClick={onHome} dot={!libraryOpen && !editing} />
      <DockIcon label="Notlar" icon="notes" onClick={onLibrary} active={libraryOpen} dot={libraryOpen} />
      <DockIcon label="Yeni not" icon="plus" onClick={onNew} />
      <DockIcon label="Ara" icon="search" onClick={onSearch} />
      <span className="hud-dock__sep" aria-hidden="true" />
      <DockIcon label="Takvim" icon="calendar" onClick={onCalendar} />
      <DockIcon label="Drive" icon="drive" href={driveUrl} />
      <span className="hud-dock__sep" aria-hidden="true" />
      <DockIcon label="Ayarlar" icon="settings" onClick={onSettings} />
      <DockIcon
        label={offline ? 'Çevrimdışı' : pending ? `${pending} bekliyor` : 'Eşitlendi'}
        icon="sync"
        onClick={onSync}
      />
      <div className="hud-dock__account" ref={accountRef}>
        <motion.button
          type="button"
          className="hud-avatar"
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.95 }}
          aria-label="Hesap"
          onClick={() => setAccountOpen((open) => !open)}
        >
          {initials || 'J'}
        </motion.button>
        <AnimatePresence>
          {accountOpen && (
            <motion.div
              className="hud-account"
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            >
              <strong>{user.name || 'Jarvis'}</strong>
              <small>{user.email}</small>
              <button type="button" onClick={onSettings}>
                Ayarlar
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setAccountOpen(false)
                  if (window.confirm('Jarvis oturumunu kapatmak istiyor musun?')) {
                    void onSignOut()
                  }
                }}
              >
                Çıkış yap
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.nav>
  )
}
