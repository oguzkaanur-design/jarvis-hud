import { describe, expect, test } from 'bun:test'
import { captureParts } from '../src/client/captureText'

describe('quick capture', () => {
  test('a single line becomes the title', () => {
    expect(captureParts('Kediyi veterinere götür')).toEqual({
      title: 'Kediyi veterinere götür',
      body: '',
    })
  })

  test('the first line is the title, the rest is the body', () => {
    expect(captureParts('Alışveriş\n- süt\n- ekmek')).toEqual({
      title: 'Alışveriş',
      body: '- süt\n- ekmek',
    })
  })

  test('a leading Markdown heading is not repeated in the title', () => {
    expect(captureParts('## Fikir\nDaha hızlı yakalama')).toEqual({
      title: 'Fikir',
      body: 'Daha hızlı yakalama',
    })
  })

  test('a long single line keeps its full text in the body', () => {
    const line = 'a'.repeat(320)
    const note = captureParts(line)
    expect(note.title).toHaveLength(300)
    expect(note.body).toBe(line)
  })

  test('blank captures still get a usable fallback title', () => {
    expect(captureParts('   \n  ')).toEqual({ title: 'Hızlı not', body: '' })
  })
})
