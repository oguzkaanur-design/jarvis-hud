import { gunzipSync, strFromU8, unzipSync } from 'fflate'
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
  /** Ekleri alınamayan dosya sayısı: arşivde yok ya da 10 MB sınırını aşıyor. */
  skippedFiles: number
}

/** Yükleme sınırıyla aynı: daha büyük bir ek zaten sunucuda reddedilir. */
const MAX_ATTACHMENT = 10 * 1024 * 1024
/** Aynı anda belleğe açılan ek sayısı; 35 MB'lık arşivlerde tepe belleği düşürür. */
const ATTACHMENT_BATCH = 6

export type KeepProgress = {
  /** `read` arşiv açılıyor, `notes` notlar, `files` ekler. */
  stage: 'read' | 'notes' | 'files'
  done: number
  total: number
}
export type KeepProgressHandler = (state: KeepProgress) => void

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
 * An archive is read in passes instead of being unpacked whole: a 35 MB Takeout
 * file is mostly photos inside the zip, and inflating all of them at once is
 * what exhausts a phone's memory. The index and the note documents are read
 * first, then the referenced attachments a few at a time.
 */
type ArchiveSource = {
  /** Every file name in the archive, still compressed. */
  paths: string[]
  /** Inflates the requested names; unknown or oversized entries are left out. */
  read(paths: string[]): Record<string, Uint8Array>
}

/**
 * Google Takeout stores each Keep note as a JSON file beside its HTML copy and
 * attachments. This reader uses the JSON when available and falls back to the
 * HTML copy for older exports.
 */
export function parseKeepArchive(
  bytes: Uint8Array,
  onProgress?: KeepProgressHandler,
): KeepArchive {
  const source = openArchive(bytes)
  const paths = source.paths
  const byName = new Map<string, string>()
  for (const path of paths) byName.set(cleanName(path), path)

  const documents = source.read(
    paths.filter((path) => /\.json$/i.test(path) || /\.html$/i.test(path)),
  )
  onProgress?.({ stage: 'read', done: 1, total: 1 })

  const notes: KeepNote[] = []
  let skipped = 0
  let skippedFiles = 0
  /** Attachments are inflated later, in batches, keyed by their archive path. */
  const pending: {
    path: string
    name: string
    mime: string
    into: KeepAttachment[]
  }[] = []

  const jsonPaths = paths.filter((path) => /\.json$/i.test(path))
  onProgress?.({ stage: 'notes', done: 0, total: jsonPaths.length })

  for (const path of jsonPaths) {
    try {
      rawNote(path)
    } catch {
      skipped += 1
    }
    onProgress?.({ stage: 'notes', done: notes.length + skipped, total: jsonPaths.length })
  }

  function rawNote(path: string): void {
    const source0 = documents[path]
    if (!source0) {
      skipped += 1
      return
    }
    let raw: KeepJson
    try {
      raw = JSON.parse(strFromU8(source0)) as KeepJson
    } catch {
      skipped += 1
      return
    }
    if (!raw || typeof raw !== 'object') {
      skipped += 1
      return
    }

    const base = path.replace(/\.json$/i, '')
    const htmlPath = byName.get(`${cleanName(base)}.html`)
    const html = htmlPath ? strFromU8(documents[htmlPath] ?? new Uint8Array()) : ''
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
      if (!key) {
        skippedFiles += 1
        continue
      }
      pending.push({
        path: key,
        name: cleanName(filePath),
        mime: text(item?.mimetype, 'application/octet-stream'),
        into: attachments,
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
      const copy = documents[path]
      if (!copy) continue
      const parts = htmlParts(strFromU8(copy))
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

  // The photos are the heavy part of the archive: open a few at a time and let
  // each batch be collected before the next one starts.
  for (let index = 0; index < pending.length; index += ATTACHMENT_BATCH) {
    const batch = pending.slice(index, index + ATTACHMENT_BATCH)
    const blobs = source.read(batch.map((entry) => entry.path))
    for (const entry of batch) {
      const blob = blobs[entry.path]
      if (!blob || blob.byteLength > MAX_ATTACHMENT) {
        skippedFiles += 1
        continue
      }
      entry.into.push({
        name: entry.name,
        mime: entry.mime,
        file: new File([new Uint8Array(blob)], entry.name, { type: entry.mime }),
      })
    }
    onProgress?.({
      stage: 'files',
      done: Math.min(index + ATTACHMENT_BATCH, pending.length),
      total: pending.length,
    })
  }

  return { notes, skipped, skippedFiles }
}

/**
 * Takeout hands out either a .zip or a .tgz/.tar.gz; the browser picker is not
 * always sure which one it is, so sniff the bytes instead of trusting a name.
 */
function openArchive(bytes: Uint8Array): ArchiveSource {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  if (isGzip) {
    let unwrapped: Uint8Array
    try {
      unwrapped = gunzipSync(bytes)
    } catch {
      throw new Error(
        'Bu .tgz arşivi açılamadı. İndirme yarım kalmış olabilir; dosyayı yeniden indir.',
      )
    }
    const entries = tarEntries(unwrapped)
    return {
      paths: Object.keys(entries),
      read: (names) => {
        const picked: Record<string, Uint8Array> = {}
        for (const name of names) {
          const found = entries[name]
          if (found && found.byteLength <= MAX_ATTACHMENT) picked[name] = found
        }
        return picked
      },
    }
  }
  if (!isZip)
    throw new Error(
      'Seçilen dosya zip/tgz arşivi değil. Takeout ekranından .zip (veya .tgz) indirip onu seç.',
    )
  return zipSource(bytes)
}

/**
 * Reads the zip's central directory once (`filter` returning false means "do
 * not inflate"), then inflates only what a pass asks for.
 */
function zipSource(bytes: Uint8Array): ArchiveSource {
  const paths: string[] = []
  try {
    unzipSync(bytes, {
      filter: (file) => {
        if (file.name) paths.push(file.name)
        return false
      },
    })
  } catch (cause) {
    throw new Error(
      isOutOfMemory(cause)
        ? 'Arşiv bu cihazın belleğine sığmadı. Aynı dosyayı bilgisayarda Chrome ile açıp oradan aktar.'
        : 'Zip dosyası okunamadı. İndirme yarım kalmış ya da dosya bozulmuş olabilir; yeniden indirip tekrar dene.',
    )
  }
  if (!paths.length) throw new Error('Bu zip arşivinde dosya bulunamadı.')
  return {
    paths,
    read: (names) => {
      const wanted = new Set(names)
      try {
        return unzipSync(bytes, {
          filter: (file) =>
            wanted.has(file.name) && file.originalSize <= MAX_ATTACHMENT,
        })
      } catch (cause) {
        if (isOutOfMemory(cause)) throw cause
        return {}
      }
    },
  }
}

/** Chrome reports an exhausted buffer as a RangeError or an allocation error. */
function isOutOfMemory(cause: unknown): boolean {
  const message = cause instanceof Error ? `${cause.name} ${cause.message}` : ''
  return /allocation|out of memory|Array buffer|RangeError/i.test(message)
}

/** Minimal tar reader: enough for the plain files inside a Takeout .tgz. */
function tarEntries(bytes: Uint8Array): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  const decoder = new TextDecoder()
  const field = (start: number, end: number) =>
    decoder
      .decode(bytes.subarray(start, end))
      .replace(/\0.*$/s, '')
      .trim()
  let offset = 0
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const size = Number.parseInt(field(offset + 124, offset + 136), 8) || 0
    const kind = String.fromCharCode(bytes[offset + 156] ?? 0x30)
    const name = field(offset, offset + 100)
    const prefix = field(offset + 345, offset + 500)
    const path = prefix ? `${prefix}/${name}` : name
    const start = offset + 512
    if (path && (kind === '0' || kind === '\0' || kind === ' '))
      files[path] = bytes.subarray(start, start + size)
    offset = start + Math.ceil(size / 512) * 512
  }
  if (!Object.keys(files).length)
    throw new Error('Bu .tgz arşivinde dosya bulunamadı.')
  return files
}

function firstLine(value: string): string {
  return (
    value
      .split('\n')
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .find(Boolean) ?? ''
  )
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
