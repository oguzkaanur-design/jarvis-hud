/** Splits captured text into a note title and body without losing content. */
export function captureParts(text: string): { title: string; body: string } {
  const clean = text.replace(/\r\n?/g, '\n').trim()
  const [first = '', ...rest] = clean.split('\n')
  const headline = first.trim().replace(/^#{1,6}\s*/, '')
  const title = (headline || 'Hızlı not').slice(0, 300)
  // A single line longer than the title limit keeps its full text as the body.
  const body = rest.join('\n').trim() || (headline.length > 300 ? clean : '')
  return { title, body }
}
