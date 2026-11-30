import ICAL from 'ical.js'
import type { Env } from './auth'

/**
 * "Bugün" agenda.
 *
 * The published ICS URL is a secret: Google and Outlook put an unguessable
 * token in it. It is sent to the Worker once, stored in D1, and never returned
 * to the browser again. The HUD only receives the parsed events for one day.
 */
export type AgendaEvent = {
  id: string
  title: string
  /** Wall-clock HH:MM in the HUD city's timezone; empty for all-day events. */
  start: string
  end: string
  allDay: boolean
  location: string
}

export type AgendaSource = 'google' | 'outlook'

export type AgendaPayload = {
  configured: boolean
  source: AgendaSource | null
  events: AgendaEvent[]
  day: string
  updatedAt: number | null
  error?: string
  stale?: boolean
}

const TABLE = 'agenda_feeds'
const MAX_URL_CHARS = 4096
const MAX_ICS_CHARS = 1_000_000
const FETCH_TIMEOUT_MS = 9_000
const CACHE_TTL_MS = 5 * 60 * 1000
const CACHE_MAX = 120
const RECURRENCE_LIMIT = 20_000

const GOOGLE_HOSTS = new Set(['calendar.google.com'])
const OUTLOOK_HOSTS = new Set([
  'outlook.com',
  'outlook.office.com',
  'outlook.office365.com',
  'outlook.live.com',
])

const agendaReady = new WeakMap<D1Database, Promise<void>>()
const agendaCache = new Map<
  string,
  {
    at: number
    url: string
    source: AgendaSource
    day: string
    events: AgendaEvent[]
    updatedAt: number
  }
>()

type Feed = { url: string; updatedAt: number }
type StoreResult =
  | { ok: true; feed: Feed | null }
  | { ok: false; error: string }
type FetchResult =
  | { ok: true; text: string; source: AgendaSource }
  | { ok: false; error: string }

function sourceForHost(host: string): AgendaSource | null {
  const normalized = host.trim().toLowerCase()
  if (GOOGLE_HOSTS.has(normalized)) return 'google'
  if (OUTLOOK_HOSTS.has(normalized)) return 'outlook'
  return null
}

/** Accept only the two public calendar providers, over HTTPS. */
export function validateCalendarUrl(
  raw: string,
): { url: URL; source: AgendaSource } | null {
  if (!raw || raw.length > MAX_URL_CHARS) return null
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  const source = sourceForHost(url.hostname)
  return source ? { url, source } : null
}

export function safeTimeZone(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value || value.length > 80) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return value
  } catch {
    return 'UTC'
  }
}

function dayInTimeZone(tz: string, now = new Date()): string {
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

export function safeDay(raw: unknown, tz: string): string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return dayInTimeZone(tz)
  }
  const [year, month, day] = raw.split('-').map(Number)
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1))
  const valid =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === (month ?? 1) - 1 &&
    date.getUTCDate() === day
  return valid ? raw : dayInTimeZone(tz)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`
}

function clock(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`
}

type DisplayTime = {
  day: string
  time: string
  allDay: boolean
}

/**
 * Floating times have no zone and are displayed exactly as written. UTC and
 * TZID values become a real instant and are rendered in the HUD city's zone.
 */
function displayTime(time: ICAL.Time, tz: string): DisplayTime {
  if (time.isDate) {
    return {
      day: dateKey(time.year, time.month, time.day),
      time: '',
      allDay: true,
    }
  }
  if (
    time.zone === ICAL.Timezone.localTimezone ||
    !time.zone ||
    time.zone.tzid === 'floating'
  ) {
    return {
      day: dateKey(time.year, time.month, time.day),
      time: clock(time.hour, time.minute),
      allDay: false,
    }
  }
  const date = time.toJSDate()
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '00'
  return {
    day: `${pick('year')}-${pick('month')}-${pick('day')}`,
    time: `${pick('hour')}:${pick('minute')}`,
    allDay: false,
  }
}

function overlapsToday(
  start: DisplayTime,
  end: DisplayTime,
  day: string,
): boolean {
  if (start.day > day) return false
  if (end.day > day) return true
  if (end.day === day) {
    if (start.day === day) return true
    // A timed event ending at exactly midnight belongs to yesterday.
    return !end.allDay && end.time !== '00:00'
  }
  return start.day === day
}

function eventTitle(event: ICAL.Event): string {
  return (event.summary || 'Etkinlik')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}

function addOccurrence(
  event: ICAL.Event,
  startTime: ICAL.Time | null | undefined,
  endTime: ICAL.Time | null | undefined,
  day: string,
  tz: string,
  out: AgendaEvent[],
): void {
  if (!startTime) return
  const start = displayTime(startTime, tz)
  const end = endTime ? displayTime(endTime, tz) : start
  if (!overlapsToday(start, end, day)) return
  const title = eventTitle(event)
  if (!title) return
  const uid = event.uid || 'event'
  const occurrence = `${uid}:${startTime.toUnixTime()}`
  out.push({
    id: occurrence,
    title,
    start: start.time,
    end: end.time,
    allDay: start.allDay,
    location: (event.location || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  })
}

/**
 * Parse one ICS document for a single day. Recurring events are expanded with
 * ical.js; exception components carry RECURRENCE-ID and are skipped because
 * their parent event already knows about them.
 */
export function parseAgendaIcs(
  ics: string,
  day: string,
  tz: string,
): { events: AgendaEvent[]; calendarName: string } {
  const root = new ICAL.Component(ICAL.parse(ics))

  for (const zone of root.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(zone)
    } catch {
      // A malformed VTIMEZONE is not worth failing the whole calendar for.
    }
  }

  const events: AgendaEvent[] = []
  for (const component of root.getAllSubcomponents('vevent')) {
    if (component.hasProperty('recurrence-id')) continue
    const status = component.getFirstPropertyValue('status')
    if (typeof status === 'string' && status.toUpperCase() === 'CANCELLED')
      continue

    let event: ICAL.Event
    try {
      event = new ICAL.Event(component)
    } catch {
      continue
    }

    try {
      if (!event.isRecurring()) {
        addOccurrence(event, event.startDate, event.endDate, day, tz, events)
        continue
      }

      const expansion = event.iterator()
      for (let index = 0; index < RECURRENCE_LIMIT; index += 1) {
        const occurrence = expansion.next()
        if (!occurrence) break
        const occurrenceDay = displayTime(occurrence, tz).day
        if (occurrenceDay < day) continue
        if (occurrenceDay > day) break
        const details = event.getOccurrenceDetails(occurrence)
        const item = details.item ?? event
        const occurrenceStatus = item.component?.getFirstPropertyValue('status')
        if (
          typeof occurrenceStatus === 'string' &&
          occurrenceStatus.toUpperCase() === 'CANCELLED'
        )
          continue
        addOccurrence(
          item,
          details.startDate,
          details.endDate,
          day,
          tz,
          events,
        )
      }
    } catch {
      // One unusual event should not hide the rest of the agenda.
    }
  }

  events.sort(
    (left, right) =>
      Number(right.allDay) - Number(left.allDay) ||
      left.start.localeCompare(right.start) ||
      left.title.localeCompare(right.title, 'tr'),
  )

  const name = root.getFirstPropertyValue('x-wr-calname')
  return {
    events,
    calendarName: typeof name === 'string' ? name.slice(0, 100) : '',
  }
}

/* ------------------------------- D1 storage ------------------------------- */

function ensureAgendaTable(db: D1Database): Promise<void> {
  const existing = agendaReady.get(db)
  if (existing) return existing
  const ready = db
    .prepare(
      `create table if not exists ${TABLE} (
        owner_sub text primary key,
        ics_url text not null,
        updated_at integer not null
      )`,
    )
    .run()
    .then(() => undefined)
    .catch(() => {
      agendaReady.delete(db)
    })
  agendaReady.set(db, ready)
  return ready
}

export async function readAgendaFeed(
  env: Env,
  userId: string,
): Promise<StoreResult> {
  if (!env.DB) return { ok: false, error: 'Takvim deposu kullanılamıyor.' }
  try {
    await ensureAgendaTable(env.DB)
    const row = await env.DB.prepare(
      `select ics_url, updated_at from ${TABLE} where owner_sub = ?`,
    )
      .bind(userId)
      .first<{ ics_url?: unknown; updated_at?: unknown }>()
    if (!row || typeof row.ics_url !== 'string')
      return { ok: true, feed: null }
    return {
      ok: true,
      feed: {
        url: row.ics_url,
        updatedAt:
          typeof row.updated_at === 'number' && Number.isFinite(row.updated_at)
            ? row.updated_at
            : 0,
      },
    }
  } catch {
    return { ok: false, error: 'Takvim kaynağı okunamadı.' }
  }
}

export async function saveAgendaFeed(
  env: Env,
  userId: string,
  feed: Feed,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!env.DB) return { ok: false, error: 'Takvim deposu kullanılamıyor.' }
  try {
    await ensureAgendaTable(env.DB)
    await env.DB.prepare(
      `insert into ${TABLE} (owner_sub, ics_url, updated_at)
       values (?, ?, ?)
       on conflict(owner_sub) do update set
         ics_url = excluded.ics_url,
         updated_at = excluded.updated_at`,
    )
      .bind(userId, feed.url, feed.updatedAt)
      .run()
    clearAgendaCache(userId)
    return { ok: true }
  } catch {
    return { ok: false, error: 'Takvim kaynağı kaydedilemedi.' }
  }
}

export async function deleteAgendaFeed(
  env: Env,
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!env.DB) return { ok: false, error: 'Takvim deposu kullanılamıyor.' }
  try {
    await ensureAgendaTable(env.DB)
    await env.DB.prepare(`delete from ${TABLE} where owner_sub = ?`)
      .bind(userId)
      .run()
    clearAgendaCache(userId)
    return { ok: true }
  } catch {
    return { ok: false, error: 'Takvim kaynağı kaldırılamadı.' }
  }
}

/* ------------------------------- ICS fetch -------------------------------- */

export async function fetchCalendarIcs(
  url: URL,
  source: AgendaSource,
): Promise<FetchResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(url.toString(), {
      headers: {
        accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
        'user-agent': 'Jarvis/1.0 (personal agenda reader)',
      },
      redirect: 'follow',
      signal: controller.signal,
    })
    if (!response.ok) {
      return {
        ok: false,
        error:
          response.status === 401 || response.status === 403
            ? 'Takvim bağlantısı artık erişilebilir değil. Yeni ICS adresini bağla.'
            : 'Takvim sunucusu yanıt vermedi.',
      }
    }

    const finalUrl = response.url ? new URL(response.url) : url
    const finalSource =
      finalUrl.protocol === 'https:' ? sourceForHost(finalUrl.hostname) : null
    if (!finalSource) {
      return {
        ok: false,
        error: 'Takvim adresi Google veya Outlook dışında bir adrese yönlendi.',
      }
    }

    const length = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(length) && length > MAX_ICS_CHARS) {
      return { ok: false, error: 'Takvim dosyası çok büyük.' }
    }
    const text = await response.text()
    if (text.length > MAX_ICS_CHARS) {
      return { ok: false, error: 'Takvim dosyası çok büyük.' }
    }
    return { ok: true, text, source: finalSource }
  } catch {
    return {
      ok: false,
      error: 'Takvim adresine ulaşılamadı; bağlantıyı kontrol et.',
    }
  } finally {
    clearTimeout(timer)
  }
}

/* -------------------------------- cache ---------------------------------- */

function clearAgendaCache(userId: string): void {
  const prefix = `${userId}|`
  for (const key of agendaCache.keys()) {
    if (key.startsWith(prefix)) agendaCache.delete(key)
  }
}

function cacheKey(userId: string, day: string, tz: string): string {
  return `${userId}|${day}|${tz}`
}

function remember(
  key: string,
  value: {
    url: string
    source: AgendaSource
    day: string
    events: AgendaEvent[]
    updatedAt: number
  },
): void {
  agendaCache.set(key, { ...value, at: Date.now() })
  if (agendaCache.size > CACHE_MAX) {
    const oldest = agendaCache.keys().next().value
    if (oldest) agendaCache.delete(oldest)
  }
}

/* -------------------------------- public --------------------------------- */

export async function loadAgenda(
  env: Env,
  userId: string,
  requestedDay: unknown,
  requestedTz: unknown,
  forceRefresh = false,
): Promise<AgendaPayload> {
  const tz = safeTimeZone(requestedTz)
  const day = safeDay(requestedDay, tz)
  const store = await readAgendaFeed(env, userId)
  if (!store.ok) {
    return {
      configured: false,
      source: null,
      events: [],
      day,
      updatedAt: null,
      error: store.error,
    }
  }
  if (!store.feed) {
    return {
      configured: false,
      source: null,
      events: [],
      day,
      updatedAt: null,
    }
  }

  const stored = validateCalendarUrl(store.feed.url)
  if (!stored) {
    return {
      configured: false,
      source: null,
      events: [],
      day,
      updatedAt: store.feed.updatedAt,
      error: 'Kayıtlı takvim adresi geçersiz. Yeni bir ICS adresi bağla.',
    }
  }

  const key = cacheKey(userId, day, tz)
  const cached = agendaCache.get(key)
  if (
    !forceRefresh &&
    cached &&
    cached.url === store.feed.url &&
    Date.now() - cached.at < CACHE_TTL_MS
  ) {
    return {
      configured: true,
      source: cached.source,
      events: cached.events,
      day,
      updatedAt: cached.updatedAt,
    }
  }

  const remote = await fetchCalendarIcs(stored.url, stored.source)
  if (!remote.ok) {
    return {
      configured: true,
      source: stored.source,
      events: cached?.events ?? [],
      day,
      updatedAt: store.feed.updatedAt,
      error: remote.error,
      stale: Boolean(cached),
    }
  }

  if (!/BEGIN:VCALENDAR/i.test(remote.text)) {
    return {
      configured: true,
      source: stored.source,
      events: cached?.events ?? [],
      day,
      updatedAt: store.feed.updatedAt,
      error: 'Takvim dosyası okunamadı. ICS adresini kontrol et.',
      stale: Boolean(cached),
    }
  }

  try {
    const parsed = parseAgendaIcs(remote.text, day, tz)
    remember(key, {
      url: store.feed.url,
      source: remote.source,
      day,
      events: parsed.events,
      updatedAt: store.feed.updatedAt,
    })
    return {
      configured: true,
      source: remote.source,
      events: parsed.events,
      day,
      updatedAt: store.feed.updatedAt,
    }
  } catch {
    return {
      configured: true,
      source: stored.source,
      events: cached?.events ?? [],
      day,
      updatedAt: store.feed.updatedAt,
      error: 'Takvim dosyası okunamadı. ICS adresini kontrol et.',
      stale: Boolean(cached),
    }
  }
}

/** Used by the save route to reject a dead or malformed link before storing it. */
export async function validateAgendaFeed(
  rawUrl: string,
): Promise<
  | { ok: true; url: URL; source: AgendaSource; text: string }
  | { ok: false; error: string }
> {
  const parsed = validateCalendarUrl(rawUrl)
  if (!parsed)
    return {
      ok: false,
      error:
        'Yalnızca Google Takvim veya Outlook HTTPS ICS adresleri kabul edilir.',
    }
  const remote = await fetchCalendarIcs(parsed.url, parsed.source)
  if (!remote.ok) return remote
  if (!/BEGIN:VCALENDAR/i.test(remote.text)) {
    return {
      ok: false,
      error: 'Bağlantı geçerli bir ICS takvimi döndürmedi.',
    }
  }
  try {
    parseAgendaIcs(
      remote.text,
      dayInTimeZone('UTC'),
      'UTC',
    )
  } catch {
    return {
      ok: false,
      error: 'Bağlantı geçerli bir ICS takvimi döndürmedi.',
    }
  }
  return {
    ok: true,
    url: parsed.url,
    source: remote.source,
    text: remote.text,
  }
}
