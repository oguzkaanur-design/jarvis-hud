import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib'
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
  id: 'pdf-fonts',
  title: 'Yazı tipi denemesi',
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

/** The BaseFont names a reader finds in the PDF, without pdf-lib's suffix. */
async function embeddedFonts(body: string): Promise<string[]> {
  const blob = await buildNotePdf(makeNote(body))
  const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()))
  const names = new Set<string>()
  for (const page of doc.getPages()) {
    const fonts = page.node.Resources()?.lookup(PDFName.of('Font'), PDFDict)
    for (const key of fonts?.keys() ?? []) {
      const base = (fonts as PDFDict)
        .lookup(key, PDFDict)
        .lookup(PDFName.of('BaseFont'), PDFName)
      names.add(base.decodeText().replace(/-\d+$/, ''))
    }
  }
  return [...names].sort()
}

describe('PDF keeps the chosen font family', () => {
  test('a bold run uses the selected serif, not the body sans', async () => {
    const fonts = await embeddedFonts('{font:georgia}**kalın cümle**{/font}')
    expect(fonts).toContain('PTSerif-Bold')
    expect(fonts).not.toContain('PTSans-Bold')
  })

  test('an italic run uses the selected serif, not the body sans', async () => {
    const fonts = await embeddedFonts('{font:georgia}*eğik cümle*{/font}')
    expect(fonts).toContain('PTSerif-Italic')
    expect(fonts).not.toContain('PTSans-Italic')
  })

  test('a code family survives bold text', async () => {
    const fonts = await embeddedFonts('{font:courier}**kalın**{/font}')
    expect(fonts.some((name) => name.startsWith('PTMono'))).toBe(true)
  })

  test('unmarked bold text keeps the body family', async () => {
    const fonts = await embeddedFonts('**kalın cümle**')
    expect(fonts).toContain('PTSans-Bold')
  })
})
