import { describe, expect, test } from 'bun:test'
import { diffText } from '../src/client/diff'

const text = (parts: { kind: string; text: string }[], kinds: string[]) =>
  parts
    .filter((part) => kinds.includes(part.kind))
    .map((part) => part.text)
    .join('')

describe('AI preview diff', () => {
  test('unchanged text is a single run', () => {
    expect(diffText('aynı metin', 'aynı metin')).toEqual([
      { kind: 'same', text: 'aynı metin' },
    ])
  })

  test('an added word is marked without rewriting the line', () => {
    const parts = diffText('bütçe toplantısı', 'bütçe toplantısı yarın')
    expect(parts.some((part) => part.kind === 'add')).toBe(true)
    expect(text(parts, ['add'])).toContain('yarın')
    expect(text(parts, ['remove'])).toBe('')
    expect(text(parts, ['same', 'add'])).toBe('bütçe toplantısı yarın')
  })

  test('a removed word stays visible as a deletion', () => {
    const parts = diffText('çok uzun bir cümle', 'uzun bir cümle')
    expect(text(parts, ['remove'])).toBe('çok ')
    expect(text(parts, ['same', 'add'])).toBe('uzun bir cümle')
  })

  test('new lines are added without losing the existing ones', () => {
    const before = '# Gündem\n- bütçe'
    const after = '# Gündem\n- bütçe\n- tarih'
    const parts = diffText(before, after)
    expect(text(parts, ['same', 'add']).trimEnd()).toBe(after)
    expect(text(parts, ['same', 'remove']).trimEnd()).toBe(before)
  })

  test('a rewritten word keeps the rest of the line unchanged', () => {
    const parts = diffText('eski başlık', 'yeni başlık')
    expect(text(parts, ['remove'])).toBe('eski')
    expect(text(parts, ['add'])).toBe('yeni')
    expect(text(parts, ['same'])).toContain(' başlık')
  })
})
