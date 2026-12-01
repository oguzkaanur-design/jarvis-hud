import { describe, expect, test } from 'bun:test'
import { bareUrlAt, renderMarkdown } from '../src/client/markdown'

const anchorCount = (html: string) => html.match(/<a /g)?.length ?? 0

describe('notlarda bağlantılar', () => {
  test('yazılan adres kendiliğinden bağlantı olur', () => {
    expect(renderMarkdown('Toplantı https://ornek.com/a?x=1 yarın')).toContain(
      '<a href="https://ornek.com/a?x=1" target="_blank" rel="noreferrer noopener">https://ornek.com/a?x=1</a>',
    )
  })

  test('www. adresi şema kazanır, metin yazıldığı gibi kalır', () => {
    expect(renderMarkdown('www.ornek.com')).toContain(
      '<a href="https://www.ornek.com" target="_blank" rel="noreferrer noopener">www.ornek.com</a>',
    )
  })

  test('adresten sonraki noktalama bağlantıya girmez', () => {
    const html = renderMarkdown('bkz https://ornek.com.')
    expect(html).toContain('>https://ornek.com</a>.')
    expect(html).not.toContain('https://ornek.com.</a>')
  })

  test('Markdown bağlantısı ikinci kez sarılmaz', () => {
    const html = renderMarkdown('[adres](https://ornek.com)')
    expect(anchorCount(html)).toBe(1)
    expect(html).toContain('>adres</a>')
  })

  test('kod içindeki adres bağlantıya dönüşmez', () => {
    const html = renderMarkdown('`https://ornek.com`')
    expect(html).toContain('<code>https://ornek.com</code>')
    expect(anchorCount(html)).toBe(0)
  })

  test('bağlantısı olmayan metin olduğu gibi kalır', () => {
    expect(renderMarkdown('düz metin, adres yok')).not.toContain('<a ')
  })

  test('imleçteki adres bulunur, noktalama ayrılır', () => {
    expect(bareUrlAt('şu adres (https://ornek.com)')).toEqual({
      url: 'https://ornek.com',
      start: 10,
      tail: ')',
    })
    expect(bareUrlAt('adres yok')).toBeNull()
  })
})
