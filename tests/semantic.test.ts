import { describe, expect, test } from 'bun:test'
import {
  buildContext,
  cosine,
  embeddingText,
  rankNotes,
  type NoteDoc,
} from '../src/worker/semantic'

const note = (id: string, body: string): NoteDoc => ({
  id,
  title: id,
  body,
  updated_at: 1,
})

describe('semantic note search', () => {
  test('cosine compares direction, not length', () => {
    expect(cosine([1, 0], [1, 0])).toBe(1)
    expect(cosine([1, 0], [0, 1])).toBe(0)
    expect(cosine([1, 0], [2, 0])).toBe(1)
    expect(cosine([], [])).toBe(0)
  })

  test('ranking keeps the closest notes and drops unrelated ones', () => {
    const notes = [note('bütçe', 'bütçe'), note('kedi', 'kedi')]
    const vectors = [
      { note_id: 'bütçe', updated_at: 1, vector: [1, 0] },
      { note_id: 'kedi', updated_at: 1, vector: [0, 1] },
    ]
    const ranked = rankNotes([1, 0.1], vectors, notes, 5)
    expect(ranked[0]?.note.id).toBe('bütçe')
    expect(ranked.some((hit) => hit.note.id === 'kedi')).toBe(false)
  })

  test('context keeps numbered sources and stays bounded', () => {
    const context = buildContext(
      [
        { note: note('Bir', 'a'.repeat(200)), score: 0.9 },
        { note: note('İki', 'b'.repeat(200)), score: 0.8 },
      ],
      600,
    )
    expect(context).toContain('[1] Bir')
    expect(context).toContain('[2] İki')
    expect(context.length).toBeLessThanOrEqual(600)
  })

  test('embedding text includes the title and truncates the body', () => {
    const text = embeddingText(note('Başlık', 'x'.repeat(10_000)))
    expect(text).toStartWith('Başlık')
    expect(text.length).toBeLessThanOrEqual(3000)
  })
})
