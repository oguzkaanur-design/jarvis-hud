/**
 * A small, deliberately limited Markdown renderer for note previews.
 * Everything is HTML-escaped before any tag is added, so note content can
 * never inject markup; links are restricted to safe schemes.
 */
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)

/**
 * Fonts the note editor offers. A note stores only the id, never raw CSS, so
 * a pasted note cannot smuggle in its own font stack.
 */
export type FontKind = 'serif' | 'sans' | 'mono'

/**
 * The families the note toolbar offers. The browser uses the exact stack;
 * the PDF embeds the closest available face of the same class (`kind`), so a
 * note written in a sans family is not printed in a serif one.
 */
export const FONT_FAMILIES: {
  id: string
  label: string
  stack: string
  kind: FontKind
}[] = [
  {
    id: 'inter',
    label: 'Inter (varsayılan)',
    stack: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
    kind: 'sans',
  },
  {
    id: 'lora',
    label: 'Lora',
    stack: "'Lora', Georgia, 'Times New Roman', serif",
    kind: 'serif',
  },
  {
    id: 'calibri',
    label: 'Calibri',
    stack: "'Calibri', 'Segoe UI', Candara, sans-serif",
    kind: 'sans',
  },
  { id: 'arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif', kind: 'sans' },
  {
    id: 'times',
    label: 'Times New Roman',
    stack: "'Times New Roman', Times, serif",
    kind: 'serif',
  },
  { id: 'georgia', label: 'Georgia', stack: 'Georgia, serif', kind: 'serif' },
  {
    id: 'verdana',
    label: 'Verdana',
    stack: 'Verdana, Geneva, sans-serif',
    kind: 'sans',
  },
  {
    id: 'tahoma',
    label: 'Tahoma',
    stack: 'Tahoma, Verdana, sans-serif',
    kind: 'sans',
  },
  {
    id: 'courier',
    label: 'Courier New',
    stack: "'Courier New', Courier, monospace",
    kind: 'mono',
  },
]

/** The CSS stack for a stored font id, or null when the id is unknown. */
export function fontStack(id: string): string | null {
  return FONT_FAMILIES.find((family) => family.id === id)?.stack ?? null
}

/** The embeddable class of a stored font id, or null when it is unknown. */
export function fontKind(id: string): FontKind | null {
  return FONT_FAMILIES.find((family) => family.id === id)?.kind ?? null
}

function safeHref(href: string): string | null {
  const trimmed = href.trim()
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed
  if (/^(\/|#)/.test(trimmed)) return trimmed
  return null
}

/**
 * A web address written as plain text. The character class stops at
 * whitespace, quotes and angle brackets, and at the sentinels the renderer
 * keeps code spans in, so code is never turned into a link.
 */
const BARE_URL_SOURCE = '(?:https?:\\/\\/|www\\.)[^\\s<>"\'`\\u0000-\\u0002]+'

/** Punctuation that follows a typed address instead of belonging to it. */
const TRAILING_PUNCTUATION = /[.,;:!?…)\]}»"']+$/

/** `www.ornek.com` needs its scheme before a browser can open it. */
export function bareUrlHref(url: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`
}

/**
 * The bare address that ends `source`, split from the punctuation after it.
 * The live editor uses it to link an address the moment it is typed.
 */
export function bareUrlAt(
  source: string,
): { url: string; start: number; tail: string } | null {
  const match = new RegExp(`${BARE_URL_SOURCE}$`, 'i').exec(source)
  if (!match) return null
  const raw = match[0] ?? ''
  const tail = TRAILING_PUNCTUATION.exec(raw)?.[0] ?? ''
  const url = raw.slice(0, raw.length - tail.length)
  if (url.length < 6) return null
  return { url, start: source.length - raw.length, tail }
}

/**
 * Links the bare addresses already present in escaped text, so a URL typed or
 * pasted into a note opens without being written as `[adres](adres)`.
 */
function linkify(text: string): string {
  return text.replace(
    new RegExp(BARE_URL_SOURCE, 'gi'),
    (match: string, offset: number, whole: string) => {
      // Nothing inside a tag (`href="…"`) and nothing in the text of a link
      // that already exists may be wrapped a second time.
      if (whole.lastIndexOf('<', offset) > whole.lastIndexOf('>', offset))
        return match
      const lowered = whole.toLowerCase()
      if (
        lowered.lastIndexOf('<a ', offset) > lowered.lastIndexOf('</a>', offset)
      )
        return match
      const tail = TRAILING_PUNCTUATION.exec(match)?.[0] ?? ''
      const url = match.slice(0, match.length - tail.length)
      if (url.length < 6) return match
      return `<a href="${bareUrlHref(url)}" target="_blank" rel="noreferrer noopener">${url}</a>${tail}`
    },
  )
}

function inline(source: string): string {
  const codes: string[] = []
  let text = escapeHtml(source).replace(/`([^`\n]+)`/g, (_match, code: string) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  })

  // Colored runs: {color:#rrggbb}metin{/color}. Only a hex value is accepted,
  // so the generated inline style can never carry extra CSS.
  text = text.replace(
    /\{color:(#[0-9a-f]{3,8})\}([\s\S]*?)\{\/color\}/gi,
    '<span style="color:$1">$2</span>',
  )

  // Inline text sizes: {size:1.2}metin{/size}. The marker only accepts a
  // decimal and is clamped, so a note cannot inject arbitrary CSS. The loop
  // expands nested size/colour runs from the inside out.
  const sizeMarker = /\{size:([0-9]+(?:\.[0-9]+)?)\}([\s\S]*?)\{\/size\}/gi
  const colorMarker = /\{color:(#[0-9a-f]{3,8})\}([\s\S]*?)\{\/color\}/gi
  const fontMarker = /\{font:([a-z][a-z0-9-]{0,23})\}([\s\S]*?)\{\/font\}/gi
  const underlineMarker = /\{u\}([\s\S]*?)\{\/u\}/gi
  for (let pass = 0; pass < 8; pass += 1) {
    const before = text
    text = text.replace(
      sizeMarker,
      (_match, raw: string, content: string) => {
        const value = Math.min(10, Math.max(0.1, Number(raw)))
        if (!Number.isFinite(value)) return content
        const safe = String(Math.round(value * 1000) / 1000)
        // A relative size keeps headings and nested runs proportional, just
        // like selecting 16 pt text inside a Word heading.
        return `<span data-ts="${safe}" style="font-size:${safe}em">${content}</span>`
      },
    )
    text = text.replace(
      colorMarker,
      (_match, color: string, content: string) =>
        `<span style="color:${color}">${content}</span>`,
    )
    text = text.replace(
      fontMarker,
      (_match, id: string, content: string) => {
        const stack = fontStack(id.toLowerCase())
        return stack
          ? `<span data-ff="${id.toLowerCase()}" style="font-family:${stack}">${content}</span>`
          : content
      },
    )
    text = text.replace(underlineMarker, '<u>$1</u>')
    if (text === before) break
  }

  // [[Not adı]] links another note; the span keeps the name so the editor can
  // turn it back into Markdown and the click handler can resolve the note.
  text = text.replace(/\[\[([^[\]\n]{1,160})\]\]/g, (match, label: string) => {
    const name = label.trim()
    return name
      ? `<span class="wikilink" role="link" data-note="${name}">${name}</span>`
      : match
  })

  text = text.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (match, alt: string, href: string) => {
      const safe = safeHref(href)
      if (!safe) return match
      // `![ad|320](…)` carries the width the photo was resized to, so the
      // layout survives sync, export and reopening the note.
      const [label, size] = alt.split('|')
      const width = Number(size)
      const setWidth =
        Number.isFinite(width) && width >= 40 && width <= 4000
          ? ` width="${Math.round(width)}"`
          : ''
      return `<img src="${safe}" alt="${(label ?? '').trim()}"${setWidth} draggable="false" loading="lazy" />`
    },
  )
  text = text.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (match, label: string, href: string) => {
      const safe = safeHref(href)
      return safe
        ? `<a href="${safe}" target="_blank" rel="noreferrer noopener">${label}</a>`
        : match
    },
  )

  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  text = text.replace(/(^|[^\w_])_([^_\n]+)_/g, '$1<em>$2</em>')
  text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
  text = text.replace(/==([^=\n]+)==/g, '<mark>$1</mark>')

  // Bare addresses last, while code spans are still placeholders: a URL typed
  // into a note is clickable without writing the Markdown link by hand.
  text = linkify(text)

  text = text.replace(
    /\u0000(\d+)\u0000/g,
    (_match, index: string) => `<code>${codes[Number(index)] ?? ''}</code>`,
  )
  return text
}

function tableCells(line: string): string[] | null {
  if (!line.includes('|')) return null
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

const isTableRule = (line: string): boolean =>
  /^\s*\|?[\s:-]*-{2,}[\s:|-]*\|?\s*$/.test(line)

/** Note names linked with [[...]], used by the backlink panel. */
export function wikiLinks(source: string): string[] {
  const found: string[] = []
  const pattern = /\[\[([^[\]\n]{1,160})\]\]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    const name = (match[1] ?? '').trim()
    if (!name) continue
    const lowered = name.toLocaleLowerCase('tr')
    if (found.some((item) => item.toLocaleLowerCase('tr') === lowered)) continue
    found.push(name)
  }
  return found
}

export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  let paragraph: string[] = []

  const closeParagraph = () => {
    if (!paragraph.length) return
    out.push(`<p>${inline(paragraph.join('\n')).replace(/\n/g, '<br />')}</p>`)
    paragraph = []
  }
  const closeList = () => {
    if (!list) return
    out.push(`</${list}>`)
    list = null
  }
  const openList = (type: 'ul' | 'ol') => {
    if (list === type) return
    closeList()
    out.push(`<${type}>`)
    list = type
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()

    if (trimmed.startsWith('```')) {
      closeParagraph()
      closeList()
      const code: string[] = []
      index += 1
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        code.push(lines[index] ?? '')
        index += 1
      }
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    if (!trimmed) {
      closeParagraph()
      closeList()
      continue
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeParagraph()
      closeList()
      out.push('<hr />')
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      closeParagraph()
      closeList()
      const level = (heading[1] ?? '#').length
      out.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`)
      continue
    }

    const header = tableCells(trimmed)
    if (header && isTableRule(lines[index + 1] ?? '')) {
      closeParagraph()
      closeList()
      index += 2
      const rows: string[][] = []
      while (index < lines.length) {
        const cells = tableCells(lines[index] ?? '')
        if (!cells || isTableRule(lines[index] ?? '')) break
        rows.push(cells)
        index += 1
      }
      index -= 1
      const head = `<thead><tr>${header
        .map((cell) => `<th>${inline(cell)}</th>`)
        .join('')}</tr></thead>`
      const body = `<tbody>${rows
        .map(
          (row) =>
            `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`,
        )
        .join('')}</tbody>`
      out.push(`<div class="table-wrap"><table>${head}${body}</table></div>`)
      continue
    }

    if (trimmed.startsWith('>')) {
      closeParagraph()
      closeList()
      const quote: string[] = []
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('>')) {
        quote.push((lines[index] ?? '').trim().replace(/^>\s?/, ''))
        index += 1
      }
      index -= 1
      out.push(
        `<blockquote>${inline(quote.join('\n')).replace(/\n/g, '<br />')}</blockquote>`,
      )
      continue
    }

    const task = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed)
    if (task) {
      closeParagraph()
      openList('ul')
      const checked = (task[1] ?? '').toLowerCase() === 'x'
      out.push(
        `<li class="task"><input type="checkbox" disabled${checked ? ' checked' : ''} aria-label="Görev" /> <span${checked ? ' class="done"' : ''}>${inline(task[2] ?? '')}</span></li>`,
      )
      continue
    }

    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed)
    if (bullet) {
      closeParagraph()
      openList('ul')
      out.push(`<li>${inline(bullet[1] ?? '')}</li>`)
      continue
    }

    const ordered = /^\d+[.)]\s+(.*)$/.exec(trimmed)
    if (ordered) {
      closeParagraph()
      openList('ol')
      out.push(`<li>${inline(ordered[1] ?? '')}</li>`)
      continue
    }

    paragraph.push(line)
  }

  closeParagraph()
  closeList()
  return out.join('\n')
}
