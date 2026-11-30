import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Attachment, Note } from '../shared/types'

/** A real PDF file made in the browser: no print dialog, no Android support
 *  needed. Text stays selectable because the Turkish serif is embedded. */
const PAGE = { width: 595.28, height: 841.89 }
const MARGIN = 46
const CONTENT = PAGE.width - MARGIN * 2

/** A4 geometry shared by the single-note and collection exports. */
export const PDF_LAYOUT = {
  width: PAGE.width,
  height: PAGE.height,
  margin: MARGIN,
  content: CONTENT,
}
const INK = rgb(0.13, 0.12, 0.11)
const SOFT = rgb(0.35, 0.32, 0.29)
const MUTED = rgb(0.48, 0.45, 0.41)
const RULE = rgb(0.82, 0.79, 0.74)

const FONT_URLS = {
  regular: '/fonts/PT_Serif-Regular.ttf',
  bold: '/fonts/PT_Serif-Bold.ttf',
  italic: '/fonts/PT_Serif-Italic.ttf',
}

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont }
type PdfColor = ReturnType<typeof rgb>
type Run = {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  color?: PdfColor
  /** Inline text-size multiplier from {size:…}. */
  scale?: number
}

type Block =
  | { kind: 'heading'; level: number; runs: Run[] }
  | { kind: 'paragraph'; runs: Run[] }
  | { kind: 'item'; ordered: boolean; index: number; runs: Run[] }
  | { kind: 'quote'; runs: Run[] }
  | { kind: 'code'; text: string }
  | { kind: 'rule' }
  | { kind: 'table'; rows: string[][] }

const INLINE =
  /(\{color:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\}|\{\/color\}|\{size:[0-9.]+\}|\{\/size\}|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|`[^`]+`|!\[[^\]]*\]\([^)]*\)|\[[^\]]+\]\([^)]*\)|\*[^*\n]+\*)/g

function markerColor(token: string): PdfColor | null {
  const hex = /^\{color:#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\}$/.exec(
    token,
  )?.[1]
  if (!hex) return null
  const full =
    hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex
  const channel = (start: number) =>
    parseInt(full.slice(start, start + 2), 16) / 255
  return rgb(channel(0), channel(2), channel(4))
}

type InlineStyle = Omit<Run, 'text' | 'color' | 'scale'>

function parseInline(
  source: string,
  base: InlineStyle = {},
  startColor?: PdfColor,
  startScale = 1,
): Run[] {
  const runs: Run[] = []
  const colors: (PdfColor | undefined)[] = [startColor]
  let color = startColor
  const scales: number[] = [startScale]
  let scale = startScale
  let index = 0
  const push = (text: string, style: InlineStyle = {}) => {
    if (text) runs.push({ text, ...base, ...style, color, scale })
  }

  const inline = new RegExp(INLINE.source, INLINE.flags)
  let match: RegExpExecArray | null = inline.exec(source)
  while (match) {
    if (match.index > index) push(source.slice(index, match.index))
    const token = match[0]
    if (token.startsWith('{color:')) {
      colors.push(color)
      color = markerColor(token) ?? color
    } else if (token === '{/color}') {
      if (colors.length > 1) color = colors.pop()
    } else if (token.startsWith('{size:')) {
      const value = Number(token.slice(6, -1))
      if (Number.isFinite(value)) {
        scales.push(scale)
        // Markers are relative to the run that contains them, so nested
        // sizes compound just as they do in the editor.
        scale *= Math.min(10, Math.max(0.1, value))
      }
    } else if (token === '{/size}') {
      if (scales.length > 1) scale = scales.pop() ?? scale
    } else if (token.startsWith('**')) {
      runs.push(...parseInline(token.slice(2, -2), { ...base, bold: true }, color, scale))
    } else if (token.startsWith('__')) {
      runs.push(...parseInline(token.slice(2, -2), { ...base, bold: true }, color, scale))
    } else if (token.startsWith('~~')) {
      runs.push(...parseInline(token.slice(2, -2), { ...base, strike: true }, color, scale))
    } else if (token.startsWith('==')) {
      // The PDF has no highlight colour; keep its words and their own colours.
      runs.push(...parseInline(token.slice(2, -2), base, color, scale))
    } else if (token.startsWith('`')) {
      push(token.slice(1, -1))
    } else if (token.startsWith('![')) {
      // Inline images are attachments; only the ink drawing is embedded.
    } else if (token.startsWith('[')) {
      push(/^\[([^\]]+)\]/.exec(token)?.[1] ?? token)
    } else if (token.startsWith('*')) {
      runs.push(...parseInline(token.slice(1, -1), { ...base, italic: true }, color, scale))
    }
    index = match.index + token.length
    match = inline.exec(source)
  }
  if (index < source.length) push(source.slice(index))
  return runs.filter((run) => run.text.length > 0)
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? ''
    const line = raw.trim()
    if (!line) continue

    if (line.startsWith('```')) {
      const code: string[] = []
      index += 1
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        code.push(lines[index] ?? '')
        index += 1
      }
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      blocks.push({ kind: 'rule' })
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: (heading[1] ?? '#').length,
        runs: parseInline(heading[2] ?? ''),
      })
      continue
    }

    if (line.startsWith('|') && (lines[index + 1] ?? '').includes('---')) {
      const rows: string[][] = []
      const cells = (value: string) =>
        value
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) =>
            cell
              .trim()
              .replace(/\{color:#[0-9a-fA-F]{3,8}\}|\{\/color\}/g, '')
              .replace(/\{size:[0-9.]+\}|\{\/size\}/g, ''),
          )
      rows.push(cells(raw))
      index += 1
      while (index < lines.length) {
        const next = lines[index] ?? ''
        if (!next.trim().startsWith('|')) break
        if (!/^[\s|:-]+$/.test(next.trim())) rows.push(cells(next))
        index += 1
      }
      index -= 1
      blocks.push({ kind: 'table', rows })
      continue
    }

    if (line.startsWith('>')) {
      const quote: string[] = []
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('>')) {
        quote.push((lines[index] ?? '').trim().replace(/^>\s?/, ''))
        index += 1
      }
      index -= 1
      blocks.push({ kind: 'quote', runs: parseInline(quote.join(' ')) })
      continue
    }

    const task = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line)
    if (task) {
      const checked = (task[1] ?? '').toLowerCase() === 'x'
      blocks.push({
        kind: 'item',
        ordered: false,
        index: checked ? 1 : 0,
        runs: [{ text: checked ? '☑ ' : '☐ ' }, ...parseInline(task[2] ?? '')],
      })
      continue
    }

    const bullet = /^[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      blocks.push({ kind: 'item', ordered: false, index: 1, runs: parseInline(bullet[1] ?? '') })
      continue
    }

    const ordered = /^(\d+)[.)]\s+(.*)$/.exec(line)
    if (ordered) {
      blocks.push({
        kind: 'item',
        ordered: true,
        index: Number(ordered[1] ?? 1),
        runs: parseInline(ordered[2] ?? ''),
      })
      continue
    }

    blocks.push({ kind: 'paragraph', runs: parseInline(line) })
  }

  return blocks
}

type Segment = {
  text: string
  font: PDFFont
  width: number
  size: number
  strike: boolean
  color?: PdfColor
}

class Sheet {
  page: PDFPage
  y: number
  readonly pages: PDFPage[] = []

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
  ) {
    this.page = doc.addPage([PAGE.width, PAGE.height])
    this.pages.push(this.page)
    this.y = PAGE.height - MARGIN
  }

  nextPage() {
    this.page = this.doc.addPage([PAGE.width, PAGE.height])
    this.pages.push(this.page)
    this.y = PAGE.height - MARGIN
  }

  need(height: number) {
    if (this.y - height < MARGIN) this.nextPage()
  }

  fontFor(run: Run, italicAsBody = false): PDFFont {
    if (run.bold) return this.fonts.bold
    if (run.italic && !italicAsBody) return this.fonts.italic
    return this.fonts.regular
  }

  /** Greedy word wrap that keeps formatting per word. */
  layout(runs: Run[], size: number, width: number, italicAsBody = false): Segment[][] {
    const lines: Segment[][] = []
    let line: Segment[] = []
    let used = 0

    for (const run of runs) {
      const font = this.fontFor(run, italicAsBody)
      const runSize = size * (run.scale ?? 1)
      const parts = run.text.split(/(\s+)/)
      for (const part of parts) {
        if (!part) continue
        const space = /^\s+$/.test(part)
        const text = space ? ' ' : part
        const advance = font.widthOfTextAtSize(text, runSize)
        if (!space && used + advance > width && line.length) {
          lines.push(line)
          line = []
          used = 0
        }
        if (space && !line.length) continue
        line.push({
          text,
          font,
          width: advance,
          size: runSize,
          strike: Boolean(run.strike),
          color: run.color,
        })
        used += advance
      }
    }
    if (line.length) lines.push(line)
    return lines
  }

  write(
    runs: Run[],
    options: {
      size: number
      indent?: number
      color?: ReturnType<typeof rgb>
      lineGap?: number
      italicAsBody?: boolean
      marker?: string
    },
  ) {
    const indent = options.indent ?? 0
    const color = options.color ?? INK
    const gap = options.lineGap ?? 1.5
    const lines = this.layout(runs, options.size, CONTENT - indent, options.italicAsBody)
    lines.forEach((segments, index) => {
      const lineSize = Math.max(
        options.size,
        ...segments.map((segment) => segment.size),
      )
      this.need(lineSize * gap)
      const baseline = this.y - lineSize
      let x = MARGIN + indent
      if (index === 0 && options.marker) {
        this.page.drawText(options.marker, {
          x,
          y: baseline,
          size: options.size,
          font: this.fonts.regular,
          color,
        })
        x += this.fonts.regular.widthOfTextAtSize(`${options.marker} `, options.size)
      }
      for (const segment of segments) {
        const segmentColor = segment.color ?? color
        this.page.drawText(segment.text, {
          x,
          y: baseline,
          size: segment.size,
          font: segment.font,
          color: segmentColor,
        })
        if (segment.strike) {
          this.page.drawLine({
            start: { x, y: baseline + segment.size * 0.3 },
            end: { x: x + segment.width, y: baseline + segment.size * 0.3 },
            thickness: 0.7,
            color: segmentColor,
          })
        }
        x += segment.width
      }
      this.y -= lineSize * gap
    })
  }
}

let fontCache: Promise<{ regular: ArrayBuffer; bold: ArrayBuffer; italic: ArrayBuffer }> | null =
  null

function loadFontBytes() {
  if (!fontCache) {
    const load = (url: string) =>
      fetch(url).then((response) => {
        if (!response.ok) throw new Error('PDF yazı tipi yüklenemedi.')
        return response.arrayBuffer()
      })
    fontCache = Promise.all([
      load(FONT_URLS.regular),
      load(FONT_URLS.bold),
      load(FONT_URLS.italic),
    ])
      .then(([regular, bold, italic]) => ({
        regular: regular as ArrayBuffer,
        bold: bold as ArrayBuffer,
        italic: italic as ArrayBuffer,
      }))
      .catch((cause) => {
        fontCache = null
        throw cause
      })
  }
  return fontCache
}

const stripDataUrl = (value: string): string =>
  value.includes(',') ? value.slice(value.indexOf(',') + 1) : value

/** Embeds the Turkish serif once per document (regular, bold, italic).
 *  Subsetting stays off on purpose: pdf-lib's fontkit fork mishandles some
 *  fonts (bold PT Serif uses a short loca table), which can drop Turkish
 *  glyphs in some PDF viewers and printer drivers. */
export async function embedMurekkepFonts(doc: PDFDocument): Promise<Fonts> {
  doc.registerFontkit(fontkit)
  const bytes = await loadFontBytes()
  return {
    regular: await doc.embedFont(bytes.regular, { subset: false }),
    bold: await doc.embedFont(bytes.bold, { subset: false }),
    italic: await doc.embedFont(bytes.italic, { subset: false }),
  }
}

/** Builds the note as a downloadable PDF blob. */
export async function buildNotePdf(
  note: Note,
  attachments: Attachment[] = [],
  ink?: string,
  scale = 1,
  /** Collection exports add one footer with the whole document's page count. */
  footer = true,
): Promise<Blob> {
  const doc = await PDFDocument.create()
  doc.setTitle(note.title.trim() || 'Başlıksız not')
  doc.setCreator('Jarvis')
  doc.setProducer('Jarvis')

  const fonts = await embedMurekkepFonts(doc)

  const sheet = new Sheet(doc, fonts)

  if (note.folder) {
    sheet.write([{ text: note.folder }], { size: 8.5, color: MUTED })
    sheet.y -= 3
  }
  sheet.write([{ text: note.title.trim() || 'Başlıksız not', bold: true }], {
    size: 20 * scale,
    lineGap: 1.32,
    italicAsBody: true,
  })
  sheet.y -= 4

  const meta = [
    new Date(note.createdAt).toLocaleDateString('tr-TR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    note.tags.length ? note.tags.map((tag) => `#${tag}`).join(' ') : '',
    note.body.trim() ? `${note.body.trim().split(/\s+/).length} kelime` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  sheet.write([{ text: meta }], { size: 8.5, color: MUTED, lineGap: 1.4 })
  sheet.y -= 6
  sheet.page.drawLine({
    start: { x: MARGIN, y: sheet.y },
    end: { x: PAGE.width - MARGIN, y: sheet.y },
    thickness: 0.8,
    color: RULE,
  })
  sheet.y -= 16

  const blocks = parseBlocks(note.body)
  for (const block of blocks) {
    switch (block.kind) {
      case 'heading': {
        const size = (block.level === 1 ? 16 : block.level === 2 ? 14 : 12.5) * scale
        sheet.need(size * 2)
        sheet.y -= size * 0.35
        sheet.write([{ ...block.runs[0], bold: true }, ...block.runs.slice(1)], {
          size,
          color: INK,
          lineGap: 1.45,
          italicAsBody: true,
        })
        sheet.y -= size * 0.35
        break
      }
      case 'paragraph':
        sheet.write(block.runs, { size: 10.8 * scale, color: SOFT })
        sheet.y -= 4
        break
      case 'item': {
        const marker = block.ordered ? `${block.index}.` : '•'
        sheet.write(block.runs, {
          size: 10.8 * scale,
          indent: 14,
          marker,
          color: SOFT,
        })
        sheet.y -= 2
        break
      }
      case 'quote':
        sheet.write(block.runs, {
          size: 10.6 * scale,
          indent: 16,
          color: MUTED,
          italicAsBody: true,
        })
        sheet.y -= 5
        break
      case 'code':
        sheet.write([{ text: block.text }], {
          size: 9.4 * scale,
          indent: 12,
          color: SOFT,
          lineGap: 1.4,
        })
        sheet.y -= 5
        break
      case 'rule':
        sheet.need(10)
        sheet.page.drawLine({
          start: { x: MARGIN, y: sheet.y - 4 },
          end: { x: PAGE.width - MARGIN, y: sheet.y - 4 },
          thickness: 0.7,
          color: RULE,
        })
        sheet.y -= 14
        break
      case 'table': {
        const columns = Math.max(...block.rows.map((row) => row.length), 1)
        const widths = Array.from({ length: columns }, (_, column) => {
          const longest = Math.max(
            ...block.rows.map((row) => (row[column] ?? '').length),
            4,
          )
          return longest
        })
        const total = widths.reduce((sum, width) => sum + width, 0)
        for (const row of block.rows) {
          const cells = Array.from({ length: columns }, (_, column) => row[column] ?? '')
          const text = cells.join('  |  ')
          sheet.write([{ text }], {
            size: 10 * scale,
            color: SOFT,
            lineGap: 1.45,
          })
          void total
        }
        sheet.y -= 5
        break
      }
    }
  }

  if (ink) {
    try {
      const image = await doc.embedPng(stripDataUrl(ink))
      const width = CONTENT
      let height = (image.height / image.width) * width
      if (height > PAGE.height - MARGIN * 2) {
        height = PAGE.height - MARGIN * 2
      }
      sheet.need(height + 16)
      sheet.y -= 8
      sheet.page.drawImage(image, {
        x: MARGIN,
        y: sheet.y - height,
        width: (image.width / image.height) * height,
        height,
      })
      sheet.y -= height + 10
    } catch {
      // A broken ink preview must never block the text export.
    }
  }

  if (attachments.length) {
    sheet.need(28 + attachments.length * 12)
    sheet.y -= 6
    sheet.write([{ text: 'Ekler', bold: true }], { size: 11 * scale })
    for (const attachment of attachments)
      sheet.write([{ text: `• ${attachment.name}` }], {
        size: 10 * scale,
        indent: 8,
        color: SOFT,
      })
  }

  if (footer) {
    const total = sheet.pages.length
    sheet.pages.forEach((page, index) => {
      const label = `${index + 1} / ${total}`
      const width = fonts.regular.widthOfTextAtSize(label, 8)
      page.drawText(label, {
        x: (PAGE.width - width) / 2,
        y: 24,
        size: 8,
        font: fonts.regular,
        color: MUTED,
      })
      page.drawText('Jarvis', {
        x: PAGE.width - MARGIN - fonts.regular.widthOfTextAtSize('Jarvis', 8),
        y: 24,
        size: 8,
        font: fonts.regular,
        color: MUTED,
      })
    })
  }

  const saved = await doc.save()
  const buffer = new ArrayBuffer(saved.byteLength)
  new Uint8Array(buffer).set(saved)
  return new Blob([buffer], { type: 'application/pdf' })
}
