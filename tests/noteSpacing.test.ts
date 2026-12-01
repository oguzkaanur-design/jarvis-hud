import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  NOTE_SPACING,
  NOTE_SPACING_IDS,
  normalizeNoteSpacing,
} from '../src/client/noteSpacing'

// `bun test` runs from the project root.
const css = readFileSync('src/client/style.css', 'utf8')

/** Reads the `--note-line` / `--note-para` pair of one CSS selector block. */
function cssSpacing(selector: string) {
  const block = new RegExp(`${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1]
  if (!block) throw new Error(`missing CSS block: ${selector}`)
  const line = /--note-line:\s*([0-9.]+)/.exec(block)?.[1]
  const para = /--note-para:\s*([0-9.]+)em/.exec(block)?.[1]
  return { line: Number(line), para: Number(para) }
}

describe('note line spacing', () => {
  test('the editor CSS and the PDF/print values are the same', () => {
    // `normal` is the root default, so it has no [data-spacing] block.
    for (const id of NOTE_SPACING_IDS.filter((id) => id !== 'normal')) {
      expect(cssSpacing(`:root\\[data-spacing='${id}'\\]`)).toEqual(
        NOTE_SPACING[id],
      )
    }
  })

  test('the root defaults match the normal preset', () => {
    expect(cssSpacing(':root')).toEqual(NOTE_SPACING.normal)
  })

  test('an unknown saved value falls back to normal', () => {
    expect(normalizeNoteSpacing('wide')).toBe('normal')
    expect(normalizeNoteSpacing(null)).toBe('normal')
    expect(normalizeNoteSpacing('double')).toBe('double')
  })
})
