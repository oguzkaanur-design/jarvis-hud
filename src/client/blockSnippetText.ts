export type MarkdownContext = {
  heading?: number
  list?: {
    ordered: boolean
    index: number
    task: boolean
    checked: boolean
    depth: number
  }
  quote?: number
}

const LIST_LINE = /^[ \t]*(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+)/
const HEADING_LINE = /^[ \t]*#{1,6}[ \t]+/
const EMPTY_TRAILING =
  /\n[ \t]*(?:[-*+][ \t]*(?:\[[ xX]\][ \t]*)?|\d+[.)][ \t]*|#{1,6}[ \t]*|>[ \t]*)$/

/** Adds the structural prefix that sits before the first selected character. */
export function frameMarkdownSlice(
  source: string,
  context: MarkdownContext,
): string {
  let text = source
    .replace(/\r\n?/g, '\n')
    .replace(EMPTY_TRAILING, '')
    .trim()
  if (!text) return ''

  const quoteDepth = context.quote ?? 0
  let quote = ''
  let rest = text
  const existingQuote = /^(?:>[ \t]?)+/.exec(text)
  if (existingQuote) {
    quote = existingQuote[0]
    rest = text.slice(quote.length)
  } else if (quoteDepth > 0) {
    quote = '> '.repeat(quoteDepth)
  }

  let structure = ''
  if (context.heading && !HEADING_LINE.test(rest))
    structure = `${'#'.repeat(context.heading)} `
  else if (context.list && !LIST_LINE.test(rest)) {
    const { ordered, index, task, checked, depth } = context.list
    const marker = task
      ? `- [${checked ? 'x' : ' '}]`
      : ordered
        ? `${index}.`
        : '-'
    structure = `${'  '.repeat(depth)}${marker} `
  }
  return `${quote}${structure}${rest}`.trimEnd()
}
