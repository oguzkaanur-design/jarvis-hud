import {
  frameMarkdownSlice,
  type MarkdownContext,
} from './blockSnippetText'
import { htmlToMarkdown } from './richtext'

/**
 * A selected range is serialized with private sentinels inside a clone of the
 * editor. Converting the whole clone keeps the Markdown that surrounds the
 * range (heading levels, list markers, task boxes and inline styling), then the
 * text between the two sentinels becomes the reusable block.
 */
const START = '\uE000MUREKKEP_BLOCK_START\uE001'
const END = '\uE000MUREKKEP_BLOCK_END\uE001'
const TEXT_NODE = 3
const ELEMENT_NODE = 1

const INLINE_TAGS = new Set([
  'STRONG',
  'B',
  'EM',
  'I',
  'DEL',
  'S',
  'STRIKE',
  'MARK',
  'CODE',
  'A',
  'SPAN',
  'FONT',
  'SUB',
  'SUP',
])

const BLOCK_TAGS = new Set([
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

type Boundary = { container: Node; offset: number }

function outermostInline(start: HTMLElement | null, root: HTMLElement) {
  let outer: HTMLElement | null = null
  for (let el = start; el && el !== root; el = el.parentElement) {
    if (BLOCK_TAGS.has(el.tagName)) break
    if (INLINE_TAGS.has(el.tagName)) outer = el
  }
  return outer
}

/** Expand a boundary out of a partially selected bold/link/colour run. */
function expandBoundary(
  container: Node,
  offset: number,
  root: HTMLElement,
  side: 'start' | 'end',
): Boundary {
  if (container.nodeType === ELEMENT_NODE) {
    const element = container as HTMLElement
    if (side === 'start' && offset >= element.childNodes.length)
      return { container, offset }
    if (side === 'end' && offset <= 0) return { container, offset }
  }
  const parent =
    container.nodeType === TEXT_NODE
      ? (container.parentElement as HTMLElement | null)
      : (container as HTMLElement)
  const inline = outermostInline(parent, root)
  if (!inline) return { container, offset }
  const holder = inline.parentNode
  if (!holder) return { container, offset }
  const index = Array.prototype.indexOf.call(holder.childNodes, inline)
  return side === 'start'
    ? { container: holder, offset: index }
    : { container: holder, offset: index + 1 }
}

function pathTo(root: Node, node: Node): number[] | null {
  const path: number[] = []
  let current: Node | null = node
  while (current && current !== root) {
    const parent: Node | null = current.parentNode
    if (!parent) return null
    path.unshift(Array.prototype.indexOf.call(parent.childNodes, current))
    current = parent
  }
  return current === root ? path : null
}

function nodeAt(root: Node, path: number[]): Node | null {
  let current: Node | null = root
  for (const index of path) {
    current = current?.childNodes[index] ?? null
    if (!current) return null
  }
  return current
}

function insertMarker(
  container: Node,
  offset: number,
  text: string,
  doc: Document,
): boolean {
  try {
    const marker = doc.createTextNode(text)
    if (container.nodeType === TEXT_NODE) {
      const node = container as Text
      const at = Math.max(0, Math.min(offset, node.data.length))
      const tail = node.splitText(at)
      tail.parentNode?.insertBefore(marker, tail)
    } else {
      const child = container.childNodes[offset] ?? null
      container.insertBefore(marker, child)
    }
    return true
  } catch {
    // A boundary on an input/table fragment cannot hold a text marker.
    return false
  }
}

function listInfo(li: HTMLElement, root: HTMLElement) {
  const list = li.parentElement
  const ordered = list?.tagName === 'OL'
  const index = list
    ? [...list.children].filter((child) => child.tagName === 'LI').indexOf(li) + 1
    : 1
  let depth = 0
  for (let parent = list; parent && parent !== root; parent = parent.parentElement) {
    if (parent.tagName === 'UL' || parent.tagName === 'OL') depth += 1
  }
  const boxes = [...li.children].filter(
    (child) => child.tagName === 'INPUT',
  ) as HTMLInputElement[]
  const box = boxes.find((input) => input.type === 'checkbox')
  return {
    ordered,
    index: Math.max(1, index),
    task: Boolean(box),
    checked: Boolean(box?.checked),
    depth: Math.max(0, depth - 1),
  }
}

function contextAt(container: Node, root: HTMLElement): MarkdownContext {
  let current =
    container.nodeType === TEXT_NODE
      ? (container.parentElement as HTMLElement | null)
      : (container as HTMLElement)
  const context: MarkdownContext = {}
  for (let el = current; el && el !== root; el = el.parentElement) {
    const heading = /^H([1-6])$/.exec(el.tagName)
    if (heading && !context.heading) context.heading = Number(heading[1])
    if (el.tagName === 'LI' && !context.list) context.list = listInfo(el, root)
    if (el.tagName === 'BLOCKQUOTE') context.quote = (context.quote ?? 0) + 1
  }
  return context
}

/** Markdown for the current non-collapsed range inside the rich editor. */
export function selectionMarkdown(
  root: HTMLElement,
  range: Range,
): string {
  if (
    range.collapsed ||
    !root.contains(range.commonAncestorContainer)
  )
    return range.toString().trim()

  const start = expandBoundary(
    range.startContainer,
    range.startOffset,
    root,
    'start',
  )
  const end = expandBoundary(range.endContainer, range.endOffset, root, 'end')
  const doc = root.ownerDocument
  if (!doc) return range.toString().trim()

  const clone = root.cloneNode(true) as HTMLElement
  const startPath = pathTo(root, start.container)
  const endPath = pathTo(root, end.container)
  if (!startPath || !endPath) return range.toString().trim()
  const startClone = nodeAt(clone, startPath)
  const endClone = nodeAt(clone, endPath)
  if (!startClone || !endClone) return range.toString().trim()

  // End first: inserting it can split a text node that the start offset uses.
  if (!insertMarker(endClone, end.offset, END, doc)) return range.toString().trim()
  if (!insertMarker(startClone, start.offset, START, doc))
    return range.toString().trim()

  const markdown = htmlToMarkdown(clone.innerHTML)
  const startAt = markdown.indexOf(START)
  const endAt =
    startAt < 0 ? -1 : markdown.indexOf(END, startAt + START.length)
  if (startAt < 0 || endAt < 0 || endAt <= startAt)
    return range.toString().trim()

  return frameMarkdownSlice(
    markdown.slice(startAt + START.length, endAt),
    contextAt(start.container, root),
  )
}
