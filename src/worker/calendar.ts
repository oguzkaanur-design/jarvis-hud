import type { Env } from './auth'
import { noteTasks } from '../shared/tasks'

/**
 * A dated task is a checklist line with an `@2026-12-01` suffix. The Worker
 * reads the same Supabase notes as the app, but signs a long-lived feed URL so
 * a phone calendar can fetch it without a browser session.
 */
export type CalendarNote = {
  id: string
  title: string
  body: string
  folder: string
  tags: string[]
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const TOKEN_CONTEXT = 'jarvis-calendar-v1:'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TASK_EVENT_HOUR = 9
const TASK_EVENT_MINUTES = 15

const supabaseUrl = (env: Env): string =>
  (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')

const supabaseSecret = (env: Env): string =>
  (env.SUPABASE_SECRET_KEY ?? '').trim()

/* ------------------------------ feed token ------------------------------- */

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1)
    binary += String.fromCharCode(bytes[index]!)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function hmacKey(env: Env): Promise<CryptoKey | null> {
  const secret = supabaseSecret(env)
  if (!secret) return null
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

/** A stable bearer token; the calendar URL can be bookmarked and re-fetched. */
export async function calendarToken(
  env: Env,
  userId: string,
): Promise<string | null> {
  const key = await hmacKey(env)
  if (!key) return null
  const payload = base64url(encoder.encode(userId))
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${TOKEN_CONTEXT}${userId}`),
  )
  return `${payload}.${base64url(new Uint8Array(signature))}`
}

export async function verifyCalendarToken(
  env: Env,
  token: string,
): Promise<string | null> {
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  try {
    const userId = decoder.decode(fromBase64url(parts[0]))
    if (!UUID.test(userId)) return null
    const key = await hmacKey(env)
    if (!key) return null
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64url(parts[1]),
      encoder.encode(`${TOKEN_CONTEXT}${userId}`),
    )
    return valid ? userId : null
  } catch {
    return null
  }
}

/* --------------------------------- ICS ----------------------------------- */

const pad = (value: number): string => String(value).padStart(2, '0')

/** ICS text values escape backslashes, semicolons, commas and newlines. */
function icsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

/** Fold long content lines at 73 UTF-8 bytes, as calendar clients expect. */
function foldLine(line: string): string {
  const parts: string[] = []
  let current = ''
  let bytes = 0
  for (const character of line) {
    const size = encoder.encode(character).length
    if (bytes + size > 73 && current) {
      parts.push(current)
      current = ''
      bytes = 0
    }
    current += character
    bytes += size
  }
  parts.push(current)
  return parts.join('\r\n ')
}

const icsStamp = (at: number): string =>
  new Date(at)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')

/** A task date is a date, not a time; each event starts at 09:00 local. */
function taskDay(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}

function clock(hour: number, minute: number): string {
  return `${pad(hour)}${pad(minute)}00`
}

/**
 * Pure builder used by the Worker and its tests. Floating local times keep a
 * task on the same calendar day regardless of the phone's time zone.
 */
export function buildCalendarIcs(
  notes: CalendarNote[],
  origin: string,
  now = Date.now(),
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Jarvis//Gorevler//TR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Jarvis Görevleri',
    'X-WR-CALDESC:Jarvis uygulamasındaki tarihli açık görevler',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]

  for (const note of notes) {
    for (const task of noteTasks({ body: note.body })) {
      if (task.done || !task.text || task.dueAt === null) continue
      const day = taskDay(task.dueAt)
      const summary = task.text.replace(/\s+/g, ' ').slice(0, 180)
      const description = [
        `Not: ${note.title.trim() || 'Başlıksız not'}`,
        note.folder ? `Defter: ${note.folder}` : '',
        '',
        `Görev: ${task.text}`,
        `Jarvis'te aç: ${origin}/?open=${encodeURIComponent(note.id)}`,
      ]
        .filter(Boolean)
        .join('\n')
      const categories = [note.folder, ...(note.tags ?? [])].filter(Boolean)

      lines.push(
        'BEGIN:VEVENT',
        `UID:${note.id}-${task.index}-${day}@jarvis.local`,
        `DTSTAMP:${icsStamp(now)}`,
        `DTSTART:${day}T${clock(TASK_EVENT_HOUR, 0)}`,
        `DTEND:${day}T${clock(TASK_EVENT_HOUR, TASK_EVENT_MINUTES)}`,
        `SUMMARY:${icsText(summary)}`,
        `DESCRIPTION:${icsText(description)}`,
        `URL:${icsText(`${origin}/?open=${encodeURIComponent(note.id)}`)}`,
        ...(categories.length
          ? [`CATEGORIES:${categories.map(icsText).join(',')}`]
          : []),
        'STATUS:CONFIRMED',
        'TRANSP:TRANSPARENT',
        'SEQUENCE:0',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${icsText(summary)}`,
        'TRIGGER:-PT0M',
        'END:VALARM',
        'END:VEVENT',
      )
    }
  }

  lines.push('END:VCALENDAR')
  return `${lines.map(foldLine).join('\r\n')}\r\n`
}

/* ------------------------------- Supabase -------------------------------- */

async function fetchCalendarNotes(
  env: Env,
  userId: string,
): Promise<CalendarNote[] | null> {
  const base = supabaseUrl(env)
  const secret = supabaseSecret(env)
  if (!base || !secret) return null
  const query = new URLSearchParams({
    select: 'id,title,body,folder,tags',
    owner_sub: `eq.${userId}`,
    deleted: 'eq.false',
    body: 'like.*@*',
    order: 'updated_at.desc',
    limit: '750',
  })
  const response = await fetch(`${base}/rest/v1/notes?${query.toString()}`, {
    headers: {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      accept: 'application/json',
    },
  }).catch(() => null)
  if (!response?.ok) return null
  const rows = (await response.json().catch(() => null)) as unknown
  if (!Array.isArray(rows)) return null

  return rows.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const row = raw as Record<string, unknown>
    if (
      typeof row.id !== 'string' ||
      typeof row.title !== 'string' ||
      typeof row.body !== 'string'
    )
      return []
    return [
      {
        id: row.id,
        title: row.title,
        body: row.body,
        folder: typeof row.folder === 'string' ? row.folder : '',
        tags: Array.isArray(row.tags)
          ? row.tags.filter((tag): tag is string => typeof tag === 'string')
          : [],
      },
    ]
  })
}

/** Reads live notes with the server key; the browser never sees this key. */
export async function buildCalendarFeed(
  env: Env,
  userId: string,
  origin: string,
): Promise<string | null> {
  const notes = await fetchCalendarNotes(env, userId)
  if (!notes) return null
  return buildCalendarIcs(notes, origin)
}
