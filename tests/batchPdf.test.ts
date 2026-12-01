import { afterAll, beforeAll, expect, test } from 'bun:test'
import { PDFDocument } from 'pdf-lib'
import { buildBatchPdf, filterNotesByDay } from '../src/client/batchPdf'
import type { Note } from '../src/shared/types'

const originalFetch = globalThis.fetch
beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    // The PDF embeds one face per family class (serif, sans, mono).
    if (url.startsWith('/fonts/')) {
      const file = Bun.file(`public${url}`)
      return new Response(await file.arrayBuffer())
    }
    return originalFetch(input)
  }) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = originalFetch
})

const makeNote = (id: string, createdAt: number, title: string): Note => ({
  id,
  title,
  body: `## ${title}\n\nBu not toplu PDF denemesi için yazıldı.\n\n- bir\n- iki`,
  tags: ['ders'],
  folder: 'Dersler',
  color: 'mint',
  ink: [],
  template: 'lined',
  pageColor: 'mint',
  pinned: false,
  archived: false,
  deleted: false,
  createdAt,
  updatedAt: createdAt,
  rev: 1,
})

const day = (value: string) => new Date(`${value}T12:00:00`).getTime()

test('a creation-date range filters the collection', () => {
  const notes = [
    makeNote('batch-note-0001', day('2026-11-01'), 'Birinci'),
    makeNote('batch-note-0002', day('2026-11-10'), 'İkinci'),
    makeNote('batch-note-0003', day('2026-11-20'), 'Üçüncü'),
  ]
  expect(
    filterNotesByDay(notes, '2026-11-05', '2026-11-15').map((note) => note.id),
  ).toEqual(['batch-note-0002'])
  expect(filterNotesByDay(notes, '', '2026-11-10')).toHaveLength(2)
  expect(filterNotesByDay(notes, '2026-11-21')).toHaveLength(0)
  expect(filterNotesByDay(notes)).toHaveLength(3)
})

test('cover and contents add pages and notes keep their own pages', async () => {
  const notes = [
    makeNote('batch-note-0011', day('2026-11-03'), 'Toplantı'),
    makeNote('batch-note-0012', day('2026-11-01'), 'Kitap'),
    makeNote('batch-note-0013', day('2026-11-02'), 'Günlük'),
  ]
  const entries = notes.map((note) => ({ note }))
  const full = await buildBatchPdf(entries, {
    title: 'Dersler',
    cover: true,
    contents: true,
    pageNumbers: true,
  })
  expect(full.type).toBe('application/pdf')
  const fullDoc = await PDFDocument.load(await full.arrayBuffer())
  expect(fullDoc.getTitle()).toBe('Dersler')
  expect(fullDoc.getPageCount()).toBe(5)

  const plain = await buildBatchPdf(entries, {
    title: 'Dersler',
    cover: false,
    contents: false,
    pageNumbers: false,
  })
  const plainDoc = await PDFDocument.load(await plain.arrayBuffer())
  expect(plainDoc.getPageCount()).toBe(3)

  const onlySecondDay = await buildBatchPdf(entries, {
    title: 'Dersler',
    cover: false,
    contents: false,
    pageNumbers: false,
    from: '2026-11-02',
    to: '2026-11-02',
  })
  const filteredDoc = await PDFDocument.load(await onlySecondDay.arrayBuffer())
  expect(filteredDoc.getPageCount()).toBe(1)
})

test('an empty date range is refused instead of making a blank PDF', async () => {
  const note = makeNote('batch-note-0021', day('2026-11-01'), 'Tek')
  await expect(
    buildBatchPdf([{ note }], {
      title: 'Boş',
      cover: true,
      contents: true,
      pageNumbers: true,
      from: '2026-12-01',
    }),
  ).rejects.toThrow('Seçilen tarih aralığında not yok.')
})
