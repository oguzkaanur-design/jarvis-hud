import { PDFDocument, rgb } from 'pdf-lib'
import type { Attachment, Note } from '../shared/types'
import { PDF_LAYOUT, buildNotePdf, embedMurekkepFonts } from './pdf'
import type { NoteSpacing } from './noteSpacing'

/**
 * One PDF for a notebook or a hand-picked set of notes: optional cover,
 * table of contents with real page numbers, and one footer for the whole
 * document instead of “1 / 3” restarting in every note.
 */
export type BatchEntry = {
  note: Note
  attachments?: Attachment[]
  ink?: string
}

export type BatchOptions = {
  title: string
  cover: boolean
  contents: boolean
  pageNumbers: boolean
  /** yyyy-mm-dd, filtered on the note's creation date. */
  from?: string
  to?: string
  /** The user's line-spacing preset; every note in the collection uses it. */
  spacing?: NoteSpacing
  /** Editor base size in px, so collection pages keep the note's punto. */
  basePx?: number
}

const INK = rgb(0.13, 0.12, 0.11)
const SOFT = rgb(0.35, 0.32, 0.29)
const MUTED = rgb(0.48, 0.45, 0.41)
const RULE = rgb(0.82, 0.79, 0.74)
const ENTRIES_PER_TOC_PAGE = 26

function dayBound(value: string | undefined, end: boolean): number | null {
  if (!value) return null
  const parsed = new Date(`${value}T00:00:00`)
  if (!Number.isFinite(parsed.getTime())) return null
  return parsed.getTime() + (end ? 86_399_999 : 0)
}

export function filterNotesByDay(
  notes: Note[],
  from?: string,
  to?: string,
): Note[] {
  const start = dayBound(from, false)
  const end = dayBound(to, true)
  return notes.filter((note) => {
    if (start !== null && note.createdAt < start) return false
    if (end !== null && note.createdAt > end) return false
    return true
  })
}

const formatDay = (value: number) =>
  new Date(value).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

function wrapText(
  text: string,
  font: { widthOfTextAtSize: (text: string, size: number) => number },
  size: number,
  width: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate
      continue
    }
    if (line) lines.push(line)
    line = word
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

function truncate(
  text: string,
  font: { widthOfTextAtSize: (text: string, size: number) => number },
  size: number,
  width: number,
): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text
  let cut = text
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > width) {
    cut = cut.slice(0, -1)
  }
  return `${cut.trimEnd()}…`
}

export async function buildBatchPdf(
  entries: BatchEntry[],
  options: BatchOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const sorted = filterNotesByDay(
    entries.map((entry) => entry.note),
    options.from,
    options.to,
  )
    .slice()
    .sort((left, right) => left.createdAt - right.createdAt)
  if (!sorted.length) throw new Error('Seçilen tarih aralığında not yok.')
  const byId = new Map(entries.map((entry) => [entry.note.id, entry]))

  const sources: { doc: PDFDocument; pages: number }[] = []
  for (let index = 0; index < sorted.length; index += 1) {
    const note = sorted[index]!
    const entry = byId.get(note.id)
    onProgress?.(index + 1, sorted.length)
    const blob = await buildNotePdf(
      note,
      entry?.attachments ?? [],
      entry?.ink,
      1,
      false,
      options.spacing ?? 'normal',
      options.basePx,
    )
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const doc = await PDFDocument.load(bytes)
    sources.push({ doc, pages: doc.getPageCount() })
  }

  const out = await PDFDocument.create()
  out.setTitle(options.title.trim() || 'Mürekkep koleksiyonu')
  out.setCreator('Mürekkep')
  out.setProducer('Mürekkep')
  const fonts = (await embedMurekkepFonts(out, ['serif'])).serif
  if (!fonts) throw new Error('PDF yazı tipi yüklenemedi.')

  if (options.cover) {
    const page = out.addPage([PDF_LAYOUT.width, PDF_LAYOUT.height])
    let y = PDF_LAYOUT.height - 170
    for (const line of wrapText(
      options.title.trim() || 'Seçili notlar',
      fonts.bold,
      30,
      PDF_LAYOUT.content,
    )) {
      page.drawText(line, {
        x: PDF_LAYOUT.margin,
        y,
        size: 30,
        font: fonts.bold,
        color: INK,
      })
      y -= 40
    }
    const dates = sorted.map((note) => note.createdAt)
    const first = formatDay(Math.min(...dates))
    const last = formatDay(Math.max(...dates))
    const span = first === last ? first : `${first} – ${last}`
    page.drawText(`${sorted.length} not · ${span}`, {
      x: PDF_LAYOUT.margin,
      y: y - 10,
      size: 12,
      font: fonts.regular,
      color: SOFT,
    })
    page.drawLine({
      start: { x: PDF_LAYOUT.margin, y: y - 32 },
      end: { x: PDF_LAYOUT.width - PDF_LAYOUT.margin, y: y - 32 },
      thickness: 0.8,
      color: RULE,
    })
    const made = `Mürekkep · ${formatDay(Date.now())}`
    page.drawText(made, {
      x: PDF_LAYOUT.margin,
      y: PDF_LAYOUT.margin,
      size: 9,
      font: fonts.regular,
      color: MUTED,
    })
  }

  const tocPages = options.contents
    ? Math.max(1, Math.ceil(sorted.length / ENTRIES_PER_TOC_PAGE))
    : 0
  const firstNotePage =
    (options.cover ? 1 : 0) + tocPages + 1
  const startPages: number[] = []
  let pageCursor = firstNotePage
  for (const source of sources) {
    startPages.push(pageCursor)
    pageCursor += source.pages
  }

  if (options.contents) {
    for (let tocPage = 0; tocPage < tocPages; tocPage += 1) {
      const page = out.addPage([PDF_LAYOUT.width, PDF_LAYOUT.height])
      let y = PDF_LAYOUT.height - PDF_LAYOUT.margin - 10
      if (tocPage === 0) {
        page.drawText('İçindekiler', {
          x: PDF_LAYOUT.margin,
          y,
          size: 19,
          font: fonts.bold,
          color: INK,
        })
        y -= 34
      } else {
        y -= 8
      }
      const slice = sorted.slice(
        tocPage * ENTRIES_PER_TOC_PAGE,
        (tocPage + 1) * ENTRIES_PER_TOC_PAGE,
      )
      for (let index = 0; index < slice.length; index += 1) {
        const note = slice[index]!
        const absolute = tocPage * ENTRIES_PER_TOC_PAGE + index
        const label = note.title.trim() || 'Başlıksız not'
        const number = String(startPages[absolute] ?? '')
        const numberWidth = fonts.regular.widthOfTextAtSize(number, 10)
        const title = truncate(
          label,
          fonts.regular,
          11,
          PDF_LAYOUT.content - numberWidth - 22,
        )
        page.drawText(title, {
          x: PDF_LAYOUT.margin,
          y,
          size: 11,
          font: fonts.regular,
          color: INK,
        })
        page.drawText(number, {
          x: PDF_LAYOUT.width - PDF_LAYOUT.margin - numberWidth,
          y,
          size: 10,
          font: fonts.regular,
          color: MUTED,
        })
        if (note.folder) {
          page.drawText(note.folder, {
            x: PDF_LAYOUT.margin,
            y: y - 11,
            size: 8,
            font: fonts.regular,
            color: MUTED,
          })
        }
        y -= note.folder ? 25 : 21
      }
    }
  }

  for (const source of sources) {
    const copied = await out.copyPages(source.doc, source.doc.getPageIndices())
    for (const page of copied) out.addPage(page)
  }

  if (options.pageNumbers) {
    const pages = out.getPages()
    const total = pages.length
    pages.forEach((page, index) => {
      if (options.cover && index === 0) return
      const label = `${index + 1} / ${total}`
      const width = fonts.regular.widthOfTextAtSize(label, 8)
      page.drawText(label, {
        x: (PDF_LAYOUT.width - width) / 2,
        y: 24,
        size: 8,
        font: fonts.regular,
        color: MUTED,
      })
      page.drawText('Mürekkep', {
        x:
          PDF_LAYOUT.width -
          PDF_LAYOUT.margin -
          fonts.regular.widthOfTextAtSize('Mürekkep', 8),
        y: 24,
        size: 8,
        font: fonts.regular,
        color: MUTED,
      })
    })
  }

  const saved = await out.save()
  const buffer = new ArrayBuffer(saved.byteLength)
  new Uint8Array(buffer).set(saved)
  return new Blob([buffer], { type: 'application/pdf' })
}
