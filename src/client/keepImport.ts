import { strFromU8, unzipSync } from 'fflate'
import type { NoteColor } from '../shared/types'

export type KeepAttachment = {
  name: string
  mime: string
  file: File
}

export type KeepNote = {
  title: string
  body: string
  tags: string[]
  createdAt: number
  updatedAt: number
  archived: boolean
  trashed: boolean
  pinned: boolean
  color: NoteColor
  attachments: KeepAttachment[]
}

export type KeepArchive = {
  notes: KeepNote[]
  /** JSON files that were not a Keep note. */
  skipped: number
}

type KeepJson = {
  title?: unknown
  textContent?: unknown
  listContent?: { text?: unknown; isChecked?: unknown }[]
  labels?: { name?: unknown }[]
  isArchived?: unknown
  isTrashed?: unknown
  isPinned?: unknown
  color?: unknown
  createdTimestampUsec?: unknown
  userEditedTimestampUsec?: unknown
  attachments?: { filePath?: unknown; mimetype?: unknown }[]
}

const COLORS: Record<string, NoteColor> = {
  DEFAULT: 'none',
  WHITE: 'none',
  RED: 'rose',
  ORANGE: 'sand',
  YELLOW: 'lemon',
  GREEN: 'mint',
  TEAL: 'mint',
  BLUE: 'sky',
  PURPLE: 'lilac',
  PINK: 'rose',
  BROWN: 'sand',
  GRAY: 'slate',
}

const text = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback

const usec = (value: unknown): number => {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0
    ? Math.round(number / 1000)
    : Date.now()
}

const colorOf = (value: unknown): NoteColor =>
  COLORS[text(value).toUpperCase()] ?? 'none'

const cleanName = (value: string): string =>
  value
    .replace(/\\/g, '/')
    .split('/')
    .pop()!
    .replace(/\?.*$/, '')

/**
 * Google Takeout stores each Keep note as a JSON file beside its HTML copy and
 * attachments. This reader uses the JSON when available and falls back to the
 * HTML copy for older exports.
 */
export function parseKeepArchive(bytes: Uint8Array): KeepArchive {
  const files = unzipSync(bytes)
  const paths = Object.keys(files)
  const byName = new Map<string, string>()
  for (const path of paths) byName.set(cleanName(path), path)

  const notes: KeepNote[] = []
  let skipped = 0

  for (const path of paths) {
    if (!/\.json$/i.test(path)) continue
    let raw: KeepJson
    try {
      raw = JSON.parse(strFromU8(files[path]!)) as KeepJson
    } catch {
      skipped += 1
      continue
    }
    if (!raw || typeof raw !== 'object') {
      skipped += 1
      continue
    }

    const base = path.replace(/\.json$/i, '')
    const htmlPath = byName.get(`${cleanName(base)}.html`)
    const html = htmlPath ? strFromU8(files[htmlPath]!) : ''
    const fallback = html ? htmlParts(html) : null
    const title = (
      text(raw.title).trim() ||
      fallback?.title ||
      firstLine(text(raw.textContent)) ||
      'Başlıksız not'
    ).slice(0, 300)

    const lines: string[] = []
    const bodyText = text(raw.textContent).trim()
    if (bodyText) lines.push(bodyText)
    if (Array.isArray(raw.listContent)) {
      for (const item of raw.listContent) {
        const label = text(item?.text).trim()
        if (label) lines.push(`- [${item?.isChecked === true ? 'x' : ' '}] ${label}`)
      }
    }
    if (!lines.length && fallback?.body) lines.push(fallback.body)
    const body = lines.join('\n\n').slice(0, 100_000)

    const tags = Array.isArray(raw.labels)
      ? raw.labels
          .map((label) => text(label?.name).trim().replace(/^#+/, '').slice(0, 40))
          .filter(Boolean)
      : []
    const created = usec(raw.createdTimestampUsec)
    const updated = usec(raw.userEditedTimestampUsec ?? raw.createdTimestampUsec)

    const attachments: KeepAttachment[] = []
    for (const item of raw.attachments ?? []) {
      const filePath = text(item?.filePath)
      if (!filePath) continue
      const key = byName.get(cleanName(filePath))
      if (!key) continue
      const name = cleanName(filePath)
      const copy = new Uint8Array(files[key]!)
      attachments.push({
        name,
        mime: text(item?.mimetype, 'application/octet-stream'),
        file: new File([copy], name, {
          type: text(item?.mimetype, 'application/octet-stream'),
        }),
      })
    }

    notes.push({
      title,
      body,
      tags: [...new Set(tags)],
      createdAt: created,
      updatedAt: Math.max(created, updated),
      archived: raw.isArchived === true,
      trashed: raw.isTrashed === true,
      pinned: raw.isPinned === true,
      color: colorOf(raw.color),
      attachments,
    })
  }

  // Old Takeout exports without JSON still have readable HTML notes.
  if (notes.length === 0) {
    for (const path of paths) {
      if (!/\.html$/i.test(path)) continue
      const parts = htmlParts(strFromU8(files[path]!))
      if (!parts.title && !parts.body) continue
      notes.push({
        title: (parts.title || firstLine(parts.body) || 'Başlıksız not').slice(0, 300),
        body: parts.body.slice(0, 100_000),
        tags: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        archived: false,
        trashed: false,
        pinned: false,
        color: 'none',
        attachments: [],
      })
    }
  }

  return { notes, skipped }
}

function firstLine(value: string): string {
  return value
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find(Boolean) ?? ''
}

const stripHtml = (value: string): string =>
  value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim()

/** The old Keep HTML export: `.title`, `.content` and `.list` elements. */
function htmlParts(source: string): { title: string; body: string } {
  const titleMatch = /<[^>]+class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i.exec(
    source,
  )
  const contentMatch =
    /<[^>]+class="[^"]*\bcontent\b[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i.exec(source)
  const title = stripHtml(titleMatch?.[1] ?? '')
  const content = stripHtml(contentMatch?.[1] ?? '')
  const list: string[] = []
  for (const match of source.matchAll(/<li([^>]*)>([\s\S]*?)<\/li>/gi)) {
    const label = stripHtml(match[2] ?? '')
    if (!label) continue
    const checked = /\bchecked\b/i.test(match[1] ?? '')
    list.push(`- [${checked ? 'x' : ' '}] ${label}`)
  }
  return { title, body: [content, ...list].filter(Boolean).join('\n\n') }
}
