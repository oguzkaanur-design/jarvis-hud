/**
 * HTML → Markdown for the live ("preview-like") editor.
 * It mirrors the subset that `renderMarkdown` understands, so a note can be
 * edited as formatted text and still be stored as plain Markdown.
 */

import { FONT_FAMILIES } from './markdown'

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT'])

const wrap = (marker: string, inner: string): string => {
  const text = inner.replace(/\u200b/g, '').trim()
  if (!text) return inner.replace(/\u200b/g, '')
  return `${marker}${text}${marker}`
}

/** `rgb(...)`, `#rgb` or `#rrggbb` → `#rrggbb`, so notes stay portable. */
function normalizeColor(value: string): string | null {
  const trimmed = value.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed)
  if (hex?.[1]) {
    const digits = hex[1].toLowerCase()
    return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(trimmed)
  if (!rgb?.[1]) return null
  const parts = rgb[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .slice(0, 3)
    .map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n)))
    return null
  return `#${parts
    .map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0'))
    .join('')}`
}

function colorOf(el: HTMLElement): string | null {
  if (el.tagName === 'FONT') {
    const attr = el.getAttribute('color')
    if (attr) return normalizeColor(attr)
  }
  const style = el.getAttribute('style') ?? ''
  const match = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)
  return match?.[1] ? normalizeColor(match[1]) : null
}

function paint(color: string, inner: string): string {
  const text = inner.replace(/\u200b/g, '').trim()
  if (!text) return inner.replace(/\u200b/g, '')
  return `{color:${color}}${text}{/color}`
}

function sizeOf(el: HTMLElement): number | null {
  const raw = el.dataset.ts
  if (!raw) return null
  const value = Number(raw)
  if (!Number.isFinite(value)) return null
  return Math.round(Math.min(10, Math.max(0.1, value)) * 1000) / 1000
}

function sized(size: number, inner: string): string {
  const text = inner.replace(/\u200b/g, '').trim()
  if (!text) return inner.replace(/\u200b/g, '')
  return `{size:${size}}${text}{/size}`
}

/** The whitelisted font id for a styled run, so notes keep only ids. */
function fontOf(el: HTMLElement): string | null {
  const raw =
    el.tagName === 'FONT'
      ? el.getAttribute('face') ?? ''
      : /(?:^|;)\s*font-family\s*:\s*([^;]+)/i.exec(
          el.getAttribute('style') ?? '',
        )?.[1] ?? ''
  const first = raw.split(',')[0]?.replace(/["']/g, '').trim().toLowerCase()
  if (!first) return null
  const match = FONT_FAMILIES.find(
    (family) =>
      family.id === first ||
      family.label.toLowerCase() === first ||
      first.startsWith(`${family.id} `),
  )
  return match?.id ?? null
}

function fonted(id: string, inner: string): string {
  const text = inner.replace(/\u200b/g, '').trim()
  if (!text) return inner.replace(/\u200b/g, '')
  return `{font:${id}}${text}{/font}`
}

function inlineOf(el: Element): string {
  let out = ''
  for (const child of el.childNodes) out += inlineNode(child)
  return out
}

function inlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE)
    return (node.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '')
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  const tag = el.tagName
  if (SKIP.has(tag)) return ''
  if (tag === 'BR') return '\n'
  if (tag === 'INPUT') {
    const box = el as HTMLInputElement
    if (box.type === 'checkbox') return box.checked ? '[x] ' : '[ ] '
    return ''
  }

  const inner = inlineOf(el)

  // A rendered [[note link]] going back to the Markdown source.
  if (tag === 'SPAN' && el.hasAttribute('data-note'))
    return `[[${el.getAttribute('data-note') ?? inner.trim()}]]`

  switch (tag) {
    case 'STRONG':
    case 'B':
      return wrap('**', inner)
    case 'EM':
    case 'I':
      return wrap('*', inner)
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return wrap('~~', inner)
    case 'MARK':
      return wrap('==', inner)
    case 'U': {
      const text = inner.replace(/\u200b/g, '').trim()
      return text ? `{u}${text}{/u}` : ''
    }
    case 'CODE':
      return inner ? `\`${inner.replace(/`/g, '')}\`` : ''
    case 'A': {
      const href = el.getAttribute('href') ?? ''
      if (!href) return inner
      // An address that became a link on its own stays plain text in the
      // Markdown; the renderer links it again, so notes do not fill up with
      // `[adres](adres)` copies of what was typed.
      const text = inner.trim()
      const bare = (value: string) =>
        value.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()
      if (text && !/\s/.test(text) && bare(text) === bare(href)) return inner
      return `[${inner}](${href})`
    }
    case 'IMG': {
      const alt = (el.getAttribute('alt') ?? '').replace(/[|\n]/g, ' ').trim()
      const src = el.getAttribute('src') ?? ''
      if (!src || src.startsWith('data:')) return ''
      // The editor writes the resized width into the alt marker, so the
      // photo keeps its size after a save, sync or reopen.
      const styleWidth = /(?:^|;)\s*width\s*:\s*(\d{1,4})(?:px)?/i.exec(
        el.getAttribute('style') ?? '',
      )?.[1]
      const width = Number(el.getAttribute('width') || styleWidth || '')
      const size =
        Number.isFinite(width) && width >= 40 && width <= 4000
          ? `|${Math.round(width)}`
          : ''
      return `![${alt}${size}](${src})`
    }
    default: {
      // Google Docs, Word and web pages paste styled spans.
      const style = el.getAttribute('style') ?? ''
      let styled = inner
      if (/font-weight\s*:\s*(bold|bolder|[6-9]00)/i.test(style))
        styled = wrap('**', styled)
      if (/font-style\s*:\s*italic/i.test(style)) styled = wrap('*', styled)
      if (/text-decoration[^;]*line-through/i.test(style))
        styled = wrap('~~', styled)
      if (/text-decoration[^;]*underline/i.test(style))
        styled = `{u}${styled}{/u}`
      const color = colorOf(el)
      if (color) styled = paint(color, styled)
      const size = sizeOf(el)
      if (size !== null) styled = sized(size, styled)
      const font = fontOf(el)
      if (font) styled = fonted(font, styled)
      return styled
    }
  }
}

/** Attachment images are blocks, wherever the browser parked them. */
const isImageNode = (node: Node): boolean =>
  node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === 'IMG'

function isBlock(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false
  const tag = (node as HTMLElement).tagName
  return BLOCKS.has(tag)
}

const BLOCKS = new Set([
  'P',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'HR',
  'TABLE',
  'SECTION',
  'ARTICLE',
])

/** Inline content of a block, with block children kept on their own lines. */
function contentOf(el: Element): string {
  let out = ''
  for (const child of el.childNodes) {
    if (isBlock(child)) out += `\n${blockNode(child)}`
    // A photo dropped inside a line keeps its place in that line; a photo
    // alone in its paragraph still gets the blank lines from the block.
    else out += inlineNode(child)
  }
  return out
}

function listOf(el: Element, ordered: boolean, depth: number): string {
  const pad = '  '.repeat(depth)
  const lines: string[] = []
  let index = 1
  for (const child of el.children) {
    if (child.tagName !== 'LI') continue
    const item = child as HTMLElement
    const box = item.querySelector('input[type="checkbox"]') as HTMLInputElement | null
    const clone = item.cloneNode(true) as HTMLElement
    for (const extra of [...clone.querySelectorAll('input[type="checkbox"]')])
      extra.remove()
    const nested = [...clone.children].filter(
      (node) => node.tagName === 'UL' || node.tagName === 'OL',
    )
    for (const node of nested) node.remove()
    const text = inlineOf(clone).replace(/\s+/g, ' ').trim()
    const marker = box ? `- [${box.checked ? 'x' : ' '}]` : ordered ? `${index}.` : '-'
    if (!box) index += 1
    lines.push(`${pad}${marker}${text ? ` ${text}` : ''}`)
    for (const node of nested) {
      lines.push(
        listOf(node, node.tagName === 'OL', depth + 1).replace(/\n+$/, ''),
      )
    }
  }
  return `${lines.join('\n')}\n`
}

function tableOf(table: Element): string {
  const rows = [...table.querySelectorAll('tr')].map((row) =>
    [...row.children].map((cell) =>
      inlineOf(cell).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim(),
    ),
  )
  if (!rows.length) return ''
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const head = rows[0] ?? []
  const body = rows.slice(1)
  return [line(head), line(head.map(() => '---')), ...body.map(line)].join('\n')
}

function blockNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE)
    return (node.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '')
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  const tag = el.tagName
  if (SKIP.has(tag)) return ''

  if (/^H[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1))
    return `${'#'.repeat(level)} ${inlineOf(el).trim()}\n\n`
  }

  switch (tag) {
    case 'UL':
      return `${listOf(el, false, 0)}\n`
    case 'OL':
      return `${listOf(el, true, 0)}\n`
    case 'BLOCKQUOTE':
      return `${contentOf(el)
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}\n\n`
    case 'PRE':
      return `\`\`\`\n${(el.textContent ?? '').replace(/\n+$/, '')}\n\`\`\`\n\n`
    case 'HR':
      return '---\n\n'
    case 'TABLE':
      return `${tableOf(el)}\n\n`
    case 'DIV':
      if (el.classList.contains('table-wrap') || el.querySelector(':scope > table')) {
        const table = el.querySelector('table')
        return table ? `${tableOf(table)}\n\n` : ''
      }
      // Chrome creates a <div> per Enter inside a contenteditable.
      return `${contentOf(el).trimEnd()}\n`
    case 'P':
      return `${contentOf(el).trimEnd()}\n\n`
    default:
      return contentOf(el)
  }
}

export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let out = ''
  for (const child of doc.body.childNodes) {
    // Chrome leaves bare text and inline tags at the root of a contenteditable,
    // so those must keep their bold/italic markers too.
    out += isBlock(child)
      ? blockNode(child)
      : isImageNode(child)
        ? `\n\n${inlineNode(child)}\n\n`
        : inlineNode(child)
  }
  return out
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .trimEnd()
}
