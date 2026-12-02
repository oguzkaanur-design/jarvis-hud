import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFPage,
} from 'pdf-lib'
import { buildNotePdf } from '../src/client/pdf'
import {
  FONT_FAMILIES,
  fontKind,
  renderMarkdown,
  type FontKind,
} from '../src/client/markdown'
import {
  NOTE_SPACING,
  NOTE_SPACING_IDS,
  noteSpacingStyle,
} from '../src/client/noteSpacing'
import type { Note } from '../src/shared/types'

const originalFetch = globalThis.fetch

beforeAll(() => {
  // Bun has no page to serve /fonts, so the embedded files come from public/.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/fonts/')) {
      return new Response(await Bun.file(`public${url}`).arrayBuffer())
    }
    return originalFetch(input)
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = originalFetch
})

/**
 * The print preview and the editor are styled by the same stylesheet, so the
 * expectations below come from `style.css` itself: a change there that breaks
 * the preview/PDF match fails here instead of on paper.
 */
const css = readFileSync('src/client/style.css', 'utf8')
const editorialCss = readFileSync('src/client/editorial.css', 'utf8')
/** The print media block comes last, so everything after it is "on paper". */
const printCss = css.slice(css.indexOf('@media print'))

const escapeSelector = (selector: string) =>
  selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The declarations of one CSS rule block. */
function declarations(source: string, selector: string): string {
  const found = new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(
    source,
  )?.[1]
  if (!found) throw new Error(`missing CSS block: ${selector}`)
  return found
}

/** 1px on screen is 1/96in, and the printed page measures inches in points. */
const printFactor = Number(
  /calc\(var\(--editor-size[^)]*\)\s*\*\s*([0-9.]+)\)/.exec(
    declarations(printCss, '.print-sheet .markdown'),
  )?.[1],
)

const editorBlock = declarations(css, '.rich-input')
const previewBlock = declarations(css, '.print-sheet .markdown')
const previewPara = /\.print-sheet \.markdown p,[\s\S]*?\{([^}]*)\}/.exec(css)?.[1]

const makeNote = (body: string, title = 'Çıktı denemesi'): Note => ({
  id: 'print-parity',
  title,
  body,
  tags: [],
  folder: '',
  color: 'none',
  ink: [],
  template: 'lined',
  pageColor: 'default',
  pinned: false,
  archived: false,
  deleted: false,
  createdAt: Date.UTC(2026, 0, 1),
  updatedAt: Date.UTC(2026, 0, 1),
  rev: 1,
})

type Drawn = { font: string; size: number; x: number; y: number }

/** The text the page paints, with the font resource and baseline it used. */
function contentText(page: PDFPage, doc: PDFDocument): string {
  const contents = page.node.Contents()
  const chunks: string[] = []
  const push = (value: unknown) => {
    const stream = value as { getContents?: () => Uint8Array } | null
    if (stream && typeof stream.getContents === 'function') {
      const bytes = stream.getContents()
      // pdf-lib deflates content streams; an unfiltered stream stays readable.
      let text: string
      try {
        text = new TextDecoder().decode(inflateSync(bytes))
      } catch {
        text = new TextDecoder().decode(bytes)
      }
      chunks.push(text)
    }
  }
  if (contents instanceof PDFArray) {
    for (let index = 0; index < contents.size(); index += 1) {
      push(doc.context.lookup(contents.get(index)))
    }
  } else {
    push(contents)
  }
  return chunks.join('\n')
}

/** Every glyph run the first page draws, plus its resource → BaseFont names. */
async function readPage(blob: Blob) {
  const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()))
  const page = doc.getPages()[0]
  if (!page) throw new Error('the PDF has no page')

  const baseNames = new Map<string, string>()
  const fonts = page.node.Resources()?.lookup(PDFName.of('Font'), PDFDict)
  for (const key of fonts?.keys() ?? []) {
    const base = (fonts as PDFDict)
      .lookup(key, PDFDict)
      .lookup(PDFName.of('BaseFont'), PDFName)
    baseNames.set(key.decodeText(), base.decodeText().replace(/-\d+$/, ''))
  }

  const draws: Drawn[] = []
  let font = ''
  let size = 0
  let x = 0
  let y = 0
  // Font resource names carry the face, e.g. /PTSerif-Bold-7098480789.
  const operators =
    /\/([^\s/()<>[\]]+)\s+([\d.]+)\s+Tf|1 0 0 1\s+([\d.-]+)\s+([\d.-]+)\s+Tm|Tj/g
  for (const match of contentText(page, doc).matchAll(operators)) {
    if (match[1] !== undefined) {
      font = match[1]
      size = Number(match[2])
    } else if (match[3] !== undefined) {
      x = Number(match[3])
      y = Number(match[4])
    } else {
      // pdf-lib paints hex strings (<0037> Tj), so a Tj ends a run.
      draws.push({ font, size, x, y })
    }
  }
  return { draws, baseNames }
}

/** The points the note body is set in: the only size that is not chrome. */
function bodyDraws(draws: Drawn[]) {
  const sizes = [...new Set(draws.map((draw) => draw.size))].filter(
    // The title is 20pt and the meta line 8.5pt in every note.
    (size) => size !== 20 && size !== 8.5,
  )
  const smallest = Math.min(...sizes)
  return {
    size: smallest,
    draws: draws.filter((draw) => draw.size === smallest),
  }
}

/**
 * Line step inside a paragraph, and the step across a paragraph break. A line
 * is painted as several runs on the same baseline, so baselines are deduped.
 */
function rhythm(draws: Drawn[]) {
  const baselines = [...new Set(draws.map((draw) => Math.round(draw.y * 1000) / 1000))]
  baselines.sort((a, b) => b - a)
  const steps: number[] = []
  for (let index = 1; index < baselines.length; index += 1) {
    steps.push((baselines[index - 1] ?? 0) - (baselines[index] ?? 0))
  }
  return { line: Math.min(...steps), para: Math.max(...steps) }
}

const close = (actual: number, expected: number, tolerance = 0.02) =>
  Math.abs(actual - expected) <= tolerance

/** Wide enough to wrap at every size the editor offers. */
const longBody = `${'Satır aralığı ölçümü için yeterince uzun bir cümle yazıyorum ve bu cümle sayfada birkaç satıra yayılsın istiyorum. '.repeat(
  3,
)}\n\nİkinci paragraf tek satırdır.`

describe('editor → print preview → PDF parity', () => {
  test('the preview is styled by the editor size and the note preset', () => {
    // Editor body, screen preview and the inline style #print-root receives.
    expect(editorBlock).toContain('font-size: var(--editor-size)')
    expect(editorBlock).toContain('line-height: var(--note-line)')
    // The editorial skin must not silently scale the editor away from print.
    expect(
      declarations(editorialCss, '.app--classic .rich-input'),
    ).toContain('font-size: var(--editor-size)')
    expect(previewBlock).toContain('font-size: var(--editor-size, 15.5px)')
    expect(previewBlock).toContain('line-height: var(--note-line, 1.55)')
    expect(previewPara).toContain('margin: 0 0 var(--note-para, 0.55em)')

    for (const id of NOTE_SPACING_IDS) {
      expect(noteSpacingStyle(id)).toEqual({
        '--note-line': String(NOTE_SPACING[id].line),
        '--note-para': `${NOTE_SPACING[id].para}em`,
      })
    }

    // The printed sheet shrinks the px size into points exactly like the PDF.
    expect(printFactor).toBe(0.75)
  })

  test('the PDF punto is the printed punto of the editor size', async () => {
    for (const basePx of [14.5, 15.5, 17.5]) {
      const blob = await buildNotePdf(
        makeNote('Gövde cümlesi.'),
        [],
        undefined,
        1,
        false,
        'normal',
        basePx,
      )
      const { draws } = await readPage(blob)
      const body = bodyDraws(draws).size
      const printed = basePx * printFactor
      expect(close(body, printed, 0.01)).toBe(true)
    }
  })

  test('the PDF line and paragraph steps match the note preset', async () => {
    for (const id of NOTE_SPACING_IDS) {
      const blob = await buildNotePdf(
        makeNote(longBody),
        [],
        undefined,
        1,
        false,
        id,
        15.5,
      )
      const { draws } = await readPage(blob)
      const { size, draws: body } = bodyDraws(draws)
      const { line, para } = rhythm(body)
      const preset = NOTE_SPACING[id]

      // Within a paragraph the baseline moves by one line box.
      expect(close(line, size * preset.line)).toBe(true)
      // A paragraph break adds its own gap after that line box.
      expect(close(para, size * (preset.line + preset.para))).toBe(true)
    }
  })

  test('every offered family keeps its class in the preview and the PDF', async () => {
    for (const family of FONT_FAMILIES) {
      const html = renderMarkdown(`{font:${family.id}}Bir cümle.{/font}`)
      expect(html).toContain(`data-ff="${family.id}"`)
      expect(html).toContain(`style="font-family:${family.stack}"`)
      expect(fontKind(family.id)).toBe(family.kind)
    }

    const faces: [string, FontKind, string][] = [
      ['georgia', 'serif', 'PTSerif'],
      ['arial', 'sans', 'PTSans'],
      ['courier', 'mono', 'PTMono'],
    ]
    for (const [id, kind, base] of faces) {
      const blob = await buildNotePdf(
        makeNote(`{font:${id}}Bir cümle.{/font}`),
        [],
        undefined,
        1,
        false,
        'normal',
        15.5,
      )
      const { draws, baseNames } = await readPage(blob)
      const run = bodyDraws(draws).draws[0]
      expect(run).toBeDefined()
      const embedded = baseNames.get(run?.font ?? '') ?? ''
      // The preview shows the chosen stack; the PDF embeds the same class.
      expect(fontKind(id)).toBe(kind)
      expect(embedded.startsWith(base)).toBe(true)
    }
  })
})
