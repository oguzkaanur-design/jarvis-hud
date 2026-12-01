import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { inflateSync } from 'node:zlib'
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  type PDFPage,
} from 'pdf-lib'
import { buildNotePdf } from '../src/client/pdf'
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

const makeNote = (body: string): Note => ({
  id: 'pdf-links',
  title: 'Bağlantı denemesi',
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

type PdfLink = { uri: string; rect: [number, number, number, number] }

/** Every /Link annotation the document carries, with its target and box. */
async function linksIn(body: string): Promise<PdfLink[]> {
  const blob = await buildNotePdf(makeNote(body))
  const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()))
  const found: PdfLink[] = []
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
    for (let index = 0; index < (annots?.size() ?? 0); index += 1) {
      const annotation = doc.context.lookup(annots!.get(index))
      if (!(annotation instanceof PDFDict)) continue
      const action = annotation.lookupMaybe(PDFName.of('A'), PDFDict)
      const uri = action?.get(PDFName.of('URI'))
      if (!(uri instanceof PDFString)) continue
      const rect = annotation.lookupMaybe(PDFName.of('Rect'), PDFArray)
      const box = (rect ? [...Array(rect.size()).keys()] : []).map((position) =>
        (rect!.get(position) as PDFNumber).asNumber(),
      ) as [number, number, number, number]
      found.push({ uri: uri.decodeText(), rect: box })
    }
  }
  return found
}

/** The words the page paints, so a link never replaces its own text. */
function paintedText(page: PDFPage): string {
  const contents = page.node.Contents()
  const streams = contents instanceof PDFArray ? contents : null
  const chunks: string[] = []
  const read = (value: unknown) => {
    const stream = value as { getContents?: () => Uint8Array } | null
    if (!stream || typeof stream.getContents !== 'function') return
    const bytes = stream.getContents()
    try {
      chunks.push(new TextDecoder().decode(inflateSync(bytes)))
    } catch {
      chunks.push(new TextDecoder().decode(bytes))
    }
  }
  if (streams) {
    for (let index = 0; index < streams.size(); index += 1) {
      read(page.doc.context.lookup(streams.get(index)))
    }
  } else {
    read(contents)
  }
  return chunks.join('\n')
}

describe('PDF bağlantıları tıklanabilir çıkar', () => {
  test('Markdown bağlantısı /Link olarak yazılır', async () => {
    const links = await linksIn('[Mürekkep](https://ornek.com/notlar)')
    expect(links).toHaveLength(1)
    expect(links[0]?.uri).toBe('https://ornek.com/notlar')
    const [x1, y1, x2, y2] = links[0]!.rect
    expect(x2).toBeGreaterThan(x1)
    expect(y2).toBeGreaterThan(y1)
    // The box stays on the A4 page the note is printed on.
    expect(x1).toBeGreaterThanOrEqual(0)
    expect(x2).toBeLessThanOrEqual(595.28)
    expect(y1).toBeGreaterThanOrEqual(0)
    expect(y2).toBeLessThanOrEqual(841.89)
  })

  test('çıplak adres de bağlantı olur, yazı olarak da basılır', async () => {
    const links = await linksIn('Toplantı notu https://ornek.com/a?x=1 yarın')
    expect(links.map((link) => link.uri)).toEqual(['https://ornek.com/a?x=1'])
    const blob = await buildNotePdf(makeNote('https://ornek.com/a?x=1'))
    const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()))
    const page = doc.getPages()[0]!
    // The address is still painted as text, not replaced by an annotation.
    const painted = paintedText(page)
    expect(painted.length).toBeGreaterThan(0)
    expect(page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.size()).toBe(1)
  })

  test('www. adresi şema kazanır, sondaki noktalama linke girmez', async () => {
    const links = await linksIn('Bak: www.ornek.com. Sonra devam.')
    expect(links.map((link) => link.uri)).toEqual(['https://www.ornek.com'])
  })

  test('kod içindeki adres bağlantıya dönüşmez', async () => {
    expect(await linksIn('`https://ornek.com` kod')).toHaveLength(0)
  })

  test('güvenli olmayan adres bağlantı olmaz', async () => {
    expect(await linksIn('[tıkla](javascript:alert(1))')).toHaveLength(0)
  })

  test('bir bağlantı ve bir adres aynı notta ayrı ayrı tıklanır', async () => {
    const links = await linksIn(
      '[Mürekkep](https://ornek.com) ve https://ikinci.example.org/yol',
    )
    expect(links.map((link) => link.uri)).toEqual([
      'https://ornek.com',
      'https://ikinci.example.org/yol',
    ])
  })
})
