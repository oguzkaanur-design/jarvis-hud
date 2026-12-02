import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { FONT_FAMILIES, fontKind } from '../src/client/markdown'

describe('note font families', () => {
  test('every family the toolbar offers has an embedded PDF class', () => {
    for (const family of FONT_FAMILIES) {
      expect(['serif', 'sans', 'mono']).toContain(family.kind)
    }
  })

  test('serif, sans and mono families stay in their own class', () => {
    expect(fontKind('georgia')).toBe('serif')
    expect(fontKind('arial')).toBe('sans')
    expect(fontKind('courier')).toBe('mono')
  })

  test('an unknown id has no class instead of a wrong font', () => {
    expect(fontKind('comic-sans')).toBeNull()
  })

  test('the app loads every editorial and legacy display family it offers', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain('family=Lora')
    expect(html).toContain('family=Newsreader')
    expect(html).toContain('family=Inter')
  })
})
