import fontkit from '@pdf-lib/fontkit'
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFString,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib'
import type { Attachment, Note } from '../shared/types'
import { fontKind, type FontKind } from './markdown'
import { NOTE_SPACING, type NoteSpacing } from './noteSpacing'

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

const FONT_URLS: Record<
  FontKind,
  { regular: string; bold: string; italic: string }
> = {
  serif: {
    regular: '/fonts/PT_Serif-Regular.ttf',
    bold: '/fonts/PT_Serif-Bold.ttf',
    italic: '/fonts/PT_Serif-Italic.ttf',
  },
  sans: {
    regular: '/fonts/PT_Sans-Web-Regular.ttf',
    bold: '/fonts/PT_Sans-Web-Bold.ttf',
    italic: '/fonts/PT_Sans-Web-Italic.ttf',
  },
  mono: {
    regular: '/fonts/PTMono-Regular.ttf',
    bold: '/fonts/PTMono-Regular.ttf',
    italic: '/fonts/PTMono-Regular.ttf',
  },
}

type Face = { regular: PDFFont; bold: PDFFont; italic: PDFFont }
/** Only the faces a document needs are embedded: serif for the title and
 *  headings, sans for body text, mono when the note contains code. */
export type Fonts = Partial<Record<FontKind, Face>>
type PdfColor = ReturnType<typeof rgb>
type Run = {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  underline?: boolean
  color?: PdfColor
  /** Inline text-size multiplier from {size:…}. */
  scale?: number
  /** Font class from {font:…}; unmarked runs take their block's default. */
  kind?: FontKind
  /** A web address: the run becomes a clickable /Link annotation. */
  href?: string
  /** Code spans keep their words and never become links. */
  code?: boolean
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
  /(\{color:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\}|\{\/color\}|\{size:[0-9.]+\}|\{\/size\}|\{font:[a-z][a-z0-9-]{0,23}\}|\{\/font\}|\{u\}|\{\/u\}|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|`[^`]+`|!\[[^\]]*\]\([^)]*\)|\[[^\]]+\]\([^)]*\)|\*[^*\n]+\*)/g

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

/** The only addresses a PDF link may point at. */
const linkUrl = (value: string): string | null => {
  const trimmed = value.trim()
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`
  return null
}

/** An address written as plain text, the way a note usually gets one. */
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi

/** Punctuation that closes the sentence instead of belonging to the address. */
const TRAILING_PUNCTUATION = /[.,;:!?…)\]}>»"]+$/

/**
 * Turns the addresses inside plain runs into link runs, so a URL typed into a
 * note is clickable in the PDF without being written as `[adres](adres)`.
 * Code spans stay untouched.
 */
function markBareLinks(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const run of runs) {
    if (run.href || run.code) {
      out.push(run)
      continue
    }
    const pattern = new RegExp(BARE_URL.source, 'gi')
    let index = 0
    let match: RegExpExecArray | null = pattern.exec(run.text)
    while (match) {
      const raw = match[0] ?? ''
      const tail = TRAILING_PUNCTUATION.exec(raw)?.[0] ?? ''
      const url = raw.slice(0, raw.length - tail.length)
      const href = url.length >= 6 ? linkUrl(url) : null
      if (!href) {
        match = pattern.exec(run.text)
        continue
      }
      const start = match.index
      if (start > index) out.push({ ...run, text: run.text.slice(index, start) })
      out.push({ ...run, text: url, href, underline: true })
      if (tail) out.push({ ...run, text: tail })
      index = start + raw.length
      match = pattern.exec(run.text)
    }
    if (index === 0) out.push(run)
    else if (index < run.text.length) out.push({ ...run, text: run.text.slice(index) })
  }
  return out
}

function parseInline(
  source: string,
  base: InlineStyle = {},
  startColor?: PdfColor,
  startScale = 1,
  startUnderline = false,
): Run[] {
  const runs: Run[] = []
  const colors: (PdfColor | undefined)[] = [startColor]
  let color = startColor
  const scales: number[] = [startScale]
  let scale = startScale
  /** Font classes: {font:arial}…{/font} nests like the size markers. */
  const kinds: (FontKind | undefined)[] = []
  let kind = base.kind
  const underlines: boolean[] = []
  let underline = startUnderline || Boolean(base.underline)
  let index = 0
  const push = (text: string, style: InlineStyle = {}) => {
    if (!text) return
    const styled = { ...base, ...style }
    runs.push({
      text,
      ...styled,
      kind: styled.kind ?? kind,
      underline: styled.underline ?? underline,
      color,
      scale,
    })
  }

  /**
   * Inline markers nest: **bold** and *italic* inside a {font:…} span must
   * keep that family, so the walk carries the current family into the
   * recursive call instead of falling back to the block's default.
   */
  const nested = (
    text: string,
    style: InlineStyle,
    startColor?: PdfColor,
    startScale = 1,
    startUnderline = false,
  ) =>
    parseInline(
      text,
      { ...base, kind, ...style },
      startColor,
      startScale,
      startUnderline,
    )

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
    } else if (token.startsWith('{font:')) {
      kinds.push(kind)
      kind = fontKind(token.slice(6, -1)) ?? kind
    } else if (token === '{/font}') {
      if (kinds.length) kind = kinds.pop()
    } else if (token === '{u}') {
      underlines.push(underline)
      underline = true
    } else if (token === '{/u}') {
      if (underlines.length) underline = underlines.pop() ?? underline
    } else if (token.startsWith('**')) {
      runs.push(...nested(token.slice(2, -2), { bold: true }, color, scale, underline))
    } else if (token.startsWith('__')) {
      runs.push(...nested(token.slice(2, -2), { bold: true }, color, scale, underline))
    } else if (token.startsWith('~~')) {
      runs.push(...nested(token.slice(2, -2), { strike: true }, color, scale, underline))
    } else if (token.startsWith('==')) {
      // The PDF has no highlight colour; keep its words and their own colours.
      runs.push(...nested(token.slice(2, -2), {}, color, scale, underline))
    } else if (token.startsWith('`')) {
      push(token.slice(1, -1), { code: true })
    } else if (token.startsWith('![')) {
      // Inline images are attachments; only the ink drawing is embedded.
    } else if (token.startsWith('[')) {
      const link = /^\[([^\]]+)\]\(([^)]*)\)$/.exec(token)
      const label = link?.[1] ?? /^\[([^\]]+)\]/.exec(token)?.[1] ?? token
      const href = link?.[2] ? linkUrl(link[2]) : null
      // The label carries the link so every word of it is clickable, while its
      // own bold/italic/font markers still nest like any other run.
      if (href)
        runs.push(
          ...nested(label, { href, underline: true }, color, scale, underline),
        )
      else push(label)
    } else if (token.startsWith('*')) {
      runs.push(...nested(token.slice(1, -1), { italic: true }, color, scale, underline))
    }
    index = match.index + token.length
    match = inline.exec(source)
  }
  if (index < source.length) push(source.slice(index))
  return markBareLinks(runs).filter((run) => run.text.length > 0)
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
              .replace(/\{size:[0-9.]+\}|\{\/size\}/g, '')
              .replace(/\{font:[a-z][a-z0-9-]*\}|\{\/font\}/g, '')
              .replace(/\{u\}|\{\/u\}/g, ''),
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
  underline: boolean
  color?: PdfColor
  /** Present when the words paint a link annotation. */
  href?: string
}

/**
 * A Link annotation over exactly the words the run painted. Readers show the
 * pointer and open the address; the text itself stays selectable.
 */
function addLinkAnnotation(
  page: PDFPage,
  href: string,
  x: number,
  baseline: number,
  width: number,
  size: number,
) {
  const context = page.doc.context
  const annotation = context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: context.obj([
      x,
      baseline - size * 0.22,
      x + width,
      baseline + size * 0.92,
    ]),
    Border: context.obj([0, 0, 0]),
    A: context.obj({ Type: 'Action', S: 'URI', URI: PDFString.of(href) }),
  })
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
  if (annots) annots.push(annotation)
  else page.node.set(PDFName.of('Annots'), context.obj([annotation]))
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

  /** A run's own {font:…} class wins; otherwise the block's default class. */
  fontFor(run: Run, italicAsBody = false, kind: FontKind = 'sans'): PDFFont {
    const face =
      this.fonts[run.kind ?? kind] ?? this.fonts.sans ?? this.fonts.serif
    if (!face) throw new Error('PDF yazı tipi yüklenemedi.')
    if (run.bold) return face.bold
    if (run.italic && !italicAsBody) return face.italic
    return face.regular
  }

  /** Greedy word wrap that keeps formatting per word. */
  layout(
    runs: Run[],
    size: number,
    width: number,
    italicAsBody = false,
    kind: FontKind = 'sans',
  ): Segment[][] {
    const lines: Segment[][] = []
    let line: Segment[] = []
    let used = 0

    for (const run of runs) {
      const font = this.fontFor(run, italicAsBody, kind)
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
          underline: Boolean(run.underline),
          color: run.color,
          href: run.href,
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
      /** Default face class for runs without their own {font:…} marker. */
      kind?: FontKind
    },
  ) {
    const indent = options.indent ?? 0
    const color = options.color ?? INK
    const gap = options.lineGap ?? 1.5
    const lines = this.layout(
      runs,
      options.size,
      CONTENT - indent,
      options.italicAsBody,
      options.kind,
    )
    lines.forEach((segments, index) => {
      const lineSize = Math.max(
        options.size,
        ...segments.map((segment) => segment.size),
      )
      this.need(lineSize * gap)
      const baseline = this.y - lineSize
      let x = MARGIN + indent
      if (index === 0 && options.marker) {
        const bullet = this.fontFor({ text: '' }, false, options.kind)
        this.page.drawText(options.marker, {
          x,
          y: baseline,
          size: options.size,
          font: bullet,
          color,
        })
        x += bullet.widthOfTextAtSize(`${options.marker} `, options.size)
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
        if (segment.underline) {
          this.page.drawLine({
            start: { x, y: baseline - segment.size * 0.12 },
            end: { x: x + segment.width, y: baseline - segment.size * 0.12 },
            thickness: 0.7,
            color: segmentColor,
          })
        }
        if (segment.href)
          addLinkAnnotation(
            this.page,
            segment.href,
            x,
            baseline,
            segment.width,
            segment.size,
          )
        x += segment.width
      }
      this.y -= lineSize * gap
    })
  }
}

type FontBytes = { regular: ArrayBuffer; bold: ArrayBuffer; italic: ArrayBuffer }
const fontCache = new Map<FontKind, Promise<FontBytes>>()

function loadFontBytes(kind: FontKind): Promise<FontBytes> {
  const cached = fontCache.get(kind)
  if (cached) return cached
  const urls = FONT_URLS[kind]
  const load = (url: string) =>
    fetch(url).then((response) => {
      if (!response.ok) throw new Error('PDF yazı tipi yüklenemedi.')
      return response.arrayBuffer()
    })
  const loading = Promise.all([
    load(urls.regular),
    load(urls.bold),
    load(urls.italic),
  ])
    .then(([regular, bold, italic]) => ({
      regular: regular as ArrayBuffer,
      bold: bold as ArrayBuffer,
      italic: italic as ArrayBuffer,
    }))
    .catch((cause) => {
      fontCache.delete(kind)
      throw cause
    })
  fontCache.set(kind, loading)
  return loading
}

const stripDataUrl = (value: string): string =>
  value.includes(',') ? value.slice(value.indexOf(',') + 1) : value

/** Embeds the faces a document needs (regular, bold, italic each).
 *  Subsetting stays off on purpose: pdf-lib's fontkit fork mishandles some
 *  fonts (bold PT Serif uses a short loca table), which can drop Turkish
 *  glyphs in some PDF viewers and printer drivers. Only used faces are
 *  embedded, so a plain note still carries one family, not three. */
export async function embedMurekkepFonts(
  doc: PDFDocument,
  kinds: FontKind[] = ['serif'],
): Promise<Fonts> {
  doc.registerFontkit(fontkit)
  const fonts: Fonts = {}
  for (const kind of kinds) {
    if (fonts[kind]) continue
    const bytes = await loadFontBytes(kind)
    fonts[kind] = {
      regular: await doc.embedFont(bytes.regular, { subset: false }),
      bold: await doc.embedFont(bytes.bold, { subset: false }),
      italic: await doc.embedFont(bytes.italic, { subset: false }),
    }
  }
  return fonts
}

/** The face classes a note needs: serif for title/headings, sans for body. */
function kindsFor(blocks: Block[]): FontKind[] {
  const kinds = new Set<FontKind>(['serif', 'sans'])
  for (const block of blocks) {
    if (block.kind === 'code') kinds.add('mono')
    if (!('runs' in block)) continue
    for (const run of block.runs) if (run.kind) kinds.add(run.kind)
  }
  return [...kinds]
}

/** Builds the note as a downloadable PDF blob. */
export async function buildNotePdf(
  note: Note,
  attachments: Attachment[] = [],
  ink?: string,
  scale = 1,
  /** Collection exports add one footer with the whole document's page count. */
  footer = true,
  /** The note's line-spacing preset; the sheet must match the editor. */
  spacing: NoteSpacing = 'normal',
  /** Editor base size in px: the body follows the note's own punto. */
  basePx = 14.4,
): Promise<Blob> {
  const doc = await PDFDocument.create()
  doc.setTitle(note.title.trim() || 'Başlıksız not')
  doc.setCreator('Mürekkep')
  doc.setProducer('Mürekkep')

  const blocks = parseBlocks(note.body)
  const fonts = await embedMurekkepFonts(doc, kindsFor(blocks))
  const chromeFace = fonts.sans ?? fonts.serif
  if (!chromeFace) throw new Error('PDF yazı tipi yüklenemedi.')

  const sheet = new Sheet(doc, fonts)
  /** Line height and paragraph gap of the note body, like the editor. */
  const rhythm = NOTE_SPACING[spacing]
  /** Body points from the editor's px size (72/96), so the punto matches. */
  const body = basePx * 0.75 * scale

  if (note.folder) {
    sheet.write([{ text: note.folder }], { size: 8.5, color: MUTED })
    sheet.y -= 3
  }
  sheet.write([{ text: note.title.trim() || 'Başlıksız not', bold: true }], {
    size: 20 * scale,
    lineGap: 1.32,
    italicAsBody: true,
    kind: 'serif',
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

  for (const block of blocks) {
    switch (block.kind) {
      case 'heading': {
        const size = body * (block.level === 1 ? 1.48 : block.level === 2 ? 1.3 : 1.16)
        sheet.need(size * 2)
        sheet.y -= size * 0.35
        sheet.write([{ ...block.runs[0], bold: true }, ...block.runs.slice(1)], {
          size,
          color: INK,
          lineGap: rhythm.line,
          italicAsBody: true,
          kind: 'serif',
        })
        sheet.y -= size * rhythm.para
        break
      }
      case 'paragraph':
        sheet.write(block.runs, {
          size: body,
          color: SOFT,
          lineGap: rhythm.line,
        })
        sheet.y -= body * rhythm.para
        break
      case 'item': {
        const marker = block.ordered ? `${block.index}.` : '•'
        sheet.write(block.runs, {
          size: body,
          indent: 14,
          marker,
          color: SOFT,
          lineGap: rhythm.line,
        })
        sheet.y -= body * rhythm.para * 0.7
        break
      }
      case 'quote':
        sheet.write(block.runs, {
          size: body * 0.98,
          indent: 16,
          color: MUTED,
          lineGap: rhythm.line,
          italicAsBody: true,
        })
        sheet.y -= body * 0.98 * rhythm.para
        break
      case 'code':
        sheet.write([{ text: block.text }], {
          size: body * 0.87,
          indent: 12,
          color: SOFT,
          lineGap: rhythm.line,
          kind: 'mono',
        })
        sheet.y -= body * 0.87 * rhythm.para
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
            size: body * 0.93,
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
    sheet.write([{ text: 'Ekler', bold: true }], { size: body * 1.02 })
    for (const attachment of attachments)
      sheet.write([{ text: `• ${attachment.name}` }], {
        size: body * 0.93,
        indent: 8,
        color: SOFT,
      })
  }

  if (footer) {
    const total = sheet.pages.length
    sheet.pages.forEach((page, index) => {
      const label = `${index + 1} / ${total}`
      const width = chromeFace.regular.widthOfTextAtSize(label, 8)
      page.drawText(label, {
        x: (PAGE.width - width) / 2,
        y: 24,
        size: 8,
        font: chromeFace.regular,
        color: MUTED,
      })
      page.drawText('Mürekkep', {
        x:
          PAGE.width -
          MARGIN -
          chromeFace.regular.widthOfTextAtSize('Mürekkep', 8),
        y: 24,
        size: 8,
        font: chromeFace.regular,
        color: MUTED,
      })
    })
  }

  const saved = await doc.save()
  const buffer = new ArrayBuffer(saved.byteLength)
  new Uint8Array(buffer).set(saved)
  return new Blob([buffer], { type: 'application/pdf' })
}
