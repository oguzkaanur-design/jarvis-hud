import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { bareUrlAt, bareUrlHref, renderMarkdown } from './markdown'
import { htmlToMarkdown } from './richtext'
import { toggleTaskAt } from './taskList'

/** A press that drifted before it was released: a drag, not a click. */
const draggedFrom = (
  press: { x: number; y: number } | null,
  event: MouseEvent,
): boolean =>
  Boolean(
    press &&
      (Math.abs(event.clientX - press.x) > 4 ||
        Math.abs(event.clientY - press.y) > 4),
  )

/** Opens a note's link in a new tab, the way the finished note does. */
const openAddress = (href: string) => {
  if (!href) return
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.target = '_blank'
  anchor.rel = 'noreferrer noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

type Props = {
  value: string
  readOnly: boolean
  /** Bumped by the note or by find/replace so external edits re-render. */
  revision: number
  placeholder: string
  onChange: (markdown: string) => void
  elRef: React.RefObject<HTMLDivElement | null>
  /** Follows a [[note link]] when one is clicked while reading or editing. */
  onOpenNote?: (title: string) => void
}

type ImageBox = { top: number; left: number; width: number; height: number }
type ImagePick = { src: string; alt: string }
type DropLine = { top: number; left: number; width: number; height: number }
type Landing = {
  range: Range | null
  block: Element | null
  boundary: Element | null
  table: Element | null
  /** True when the photo can join the text exactly at the caret. */
  inline: boolean
}

const BLOCK_SELECTOR =
  'p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th'

/** Text or media that must survive the photo being moved out. */
const hasContent = (node: Node | null): boolean =>
  Boolean(
    node?.textContent?.trim() ||
      (node as Element | null)?.querySelector?.('img, br, input, table, hr'),
  )

/**
 * The note body edited as formatted text: what you see is the note itself,
 * not its Markdown source. Pasting keeps bold, italic, headings and lists.
 * Photos are part of the text: tap one to resize it, then drag the photo
 * itself (or its "Taşı" grip) anywhere in the note; the width travels with the
 * Markdown.
 */
export function RichBody({
  value,
  readOnly,
  revision,
  placeholder,
  onChange,
  elRef,
  onOpenNote,
}: Props) {
  const last = useRef(value)
  const seen = useRef(-1)
  const imageEl = useRef<HTMLImageElement | null>(null)
  const [picked, setPicked] = useState<ImagePick | null>(null)
  const [box, setBox] = useState<ImageBox | null>(null)
  const [dropLine, setDropLine] = useState<DropLine | null>(null)
  const [moving, setMoving] = useState(false)

  // Handlers are read through a ref so the listeners below attach only once.
  const handlers = useRef({ onChange, onOpenNote, readOnly })
  handlers.current = { onChange, onOpenNote, readOnly }

  // Enter should make a paragraph, not a browser-specific <div>. Markdown and
  // the note's line spacing both work in paragraphs, the way Word does it;
  // without this every engine chose differently and the gap jumped around.
  useEffect(() => {
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p')
    } catch {
      // Engines without the command still get it from the CSS rules.
    }
  }, [])

  /** Writes the live DOM back as Markdown after an image edit. */
  const save = () => {
    const el = elRef.current
    if (!el) return
    const markdown = htmlToMarkdown(el.innerHTML)
    if (markdown === last.current) return
    last.current = markdown
    handlers.current.onChange(markdown)
  }

  const measure = (): ImageBox | null => {
    const img = imageEl.current
    if (!img) return null
    const rect = img.getBoundingClientRect()
    return {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    }
  }

  const selectImage = (img: HTMLImageElement) => {
    imageEl.current?.classList.remove('img--selected')
    imageEl.current = img
    img.classList.add('img--selected')
    setPicked({
      src: img.getAttribute('src') ?? '',
      alt: img.getAttribute('alt') ?? '',
    })
    setBox(measure())
  }

  const clearImage = () => {
    imageEl.current?.classList.remove('img--selected')
    imageEl.current = null
    setPicked(null)
    setBox(null)
    setDropLine(null)
  }

  const imageActions = useRef({ select: selectImage, clear: clearImage })
  imageActions.current = { select: selectImage, clear: clearImage }

  /** Where the pointer went down, so a drag is told apart from a click. */
  const press = useRef<{ x: number; y: number } | null>(null)

  /** The browser's own drag would fight the pointer drag below. */
  const markImages = (el: HTMLElement) => {
    for (const img of el.querySelectorAll<HTMLImageElement>('img'))
      img.draggable = false
  }

  const paint = () => {
    const el = elRef.current
    if (!el) return
    el.innerHTML = renderMarkdown(last.current)
    seen.current = revision
    enableTaskBoxes()
    markImages(el)
    // The repaint replaced the nodes, so the floating tools must not keep
    // pointing at the detached photo they were opened for.
    clearImage()
  }

  /** Read-only previews keep their checkboxes disabled; the editor's do not. */
  const enableTaskBoxes = () => {
    const el = elRef.current
    if (!el || readOnly) return
    for (const box of el.querySelectorAll<HTMLInputElement>(
      'li.task input[type="checkbox"]',
    )) {
      box.disabled = false
      box.setAttribute('contenteditable', 'false')
      box.setAttribute('aria-label', 'Görevi tamamla')
    }
  }

  // First paint and every outside change (another device, find/replace…).
  useEffect(() => {
    const el = elRef.current
    if (!el) return
    const focused = document.activeElement === el
    const forced = revision !== seen.current
    const external = value !== last.current
    // An external body arriving mid-typing would wipe the caret; a forced
    // repaint (find/replace, undo) is allowed to replace it.
    if (!forced && (!external || focused)) return
    last.current = value
    el.innerHTML = renderMarkdown(value)
    seen.current = revision
    enableTaskBoxes()
    markImages(el)
    clearImage()
  }, [value, revision, elRef])

  useEffect(() => {
    paint()
    // Only on mount; later renders are driven by value/revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The toolbar floats over the photo, so it follows scrolling and rotation.
  useEffect(() => {
    if (!picked) return
    const update = () => {
      const next = measure()
      if (next) setBox(next)
    }
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [picked])

  const applyWidth = (img: HTMLImageElement, width: number) => {
    const el = elRef.current
    if (!el) return
    const max = Math.max(140, el.clientWidth)
    const next = Math.round(Math.min(max, Math.max(80, width)))
    img.setAttribute('width', String(next))
    img.style.width = `${next}px`
    img.style.height = 'auto'
    setBox(measure())
  }

  const setImageWidth = (width: number) => {
    const img = imageEl.current
    if (!img) return
    applyWidth(img, width)
    save()
  }

  /** The corner grip: drag left and right to resize the photo live. */
  const startResize = (event: React.PointerEvent) => {
    const img = imageEl.current
    if (!img) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = img.getBoundingClientRect().width
    const move = (pointer: PointerEvent) => {
      applyWidth(img, startWidth + pointer.clientX - startX)
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      save()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  /** The caret under the finger, but only while it is inside the note. */
  const caretAt = (x: number, y: number): Range | null => {
    const el = elRef.current
    if (!el) return null
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null
      caretPositionFromPoint?: (
        x: number,
        y: number,
      ) => { offsetNode: Node; offset: number } | null
    }
    let range: Range | null = doc.caretRangeFromPoint?.(x, y) ?? null
    if (!range && doc.caretPositionFromPoint) {
      const point = doc.caretPositionFromPoint(x, y)
      if (point) {
        range = document.createRange()
        range.setStart(point.offsetNode, point.offset)
        range.collapse(true)
      }
    }
    return range && el.contains(range.startContainer) ? range : null
  }

  /** The paragraph around a caret; the editor itself is not a block. */
  const blockAt = (node: Node | null): Element | null => {
    const el = elRef.current
    if (!el || !node) return null
    const host =
      node.nodeType === Node.ELEMENT_NODE
        ? (node as Element)
        : (node.parentElement ?? null)
    const found = host?.closest(BLOCK_SELECTOR) ?? null
    return found && found !== el && el.contains(found) ? found : null
  }

  /** The first block starting below y; null means "after everything". */
  const boundaryAt = (y: number): Element | null => {
    const el = elRef.current
    if (!el) return null
    for (const child of el.children) {
      const rect = child.getBoundingClientRect()
      if (y < rect.top + rect.height / 2) return child
    }
    return null
  }

  /**
   * Where a photo released at (x, y) lands: in the text under the finger, or
   * before this boundary when the finger is over empty space.
   */
  const landingAt = (x: number, y: number): Landing | null => {
    const el = elRef.current
    if (!el) return null
    const frame = el.getBoundingClientRect()
    const range =
      y >= frame.top + 2 && y <= frame.bottom - 2 ? caretAt(x, y) : null
    const block = range ? blockAt(range.startContainer) : null
    // A table is one block, wrapper or not; a photo inside a cell would be
    // clipped by the table's scroll box, so the outermost box wins.
    const table =
      block?.closest('.table-wrap') ?? block?.closest('table') ?? null
    // Directly on a line the photo joins the text at the caret; in a gap
    // between blocks it gets a line of its own at the nearest boundary.
    const caret = range?.getClientRects()[0]
    const onLine = !caret || (y >= caret.top - 2 && y <= caret.bottom + 2)
    const inline = Boolean(
      range && block && !table && block.tagName !== 'PRE' && onLine,
    )
    return {
      range,
      block,
      boundary: inline || table ? null : boundaryAt(y),
      table,
      inline,
    }
  }

  /** A caret or line showing the exact place the photo will drop into. */
  const dropLineAt = (landing: Landing | null): DropLine | null => {
    const el = elRef.current
    if (!el || !landing) return null
    const frame = el.getBoundingClientRect()
    const bar = (top: number, left: number, right: number): DropLine => ({
      top: Math.round(top),
      left: Math.round(Math.max(frame.left, left)),
      width: Math.round(Math.max(40, Math.min(el.clientWidth, right - left))),
      height: 3,
    })
    // Joining a line shows a caret at the insertion point.
    if (landing.inline) {
      const caret = landing.range?.getClientRects()[0]
      if (caret)
        return {
          top: Math.round(caret.top),
          left: Math.round(caret.left),
          width: 3,
          height: Math.round(caret.height) || 22,
        }
    }
    // A table's cells sit in a scroll box that would clip the photo, so the
    // line follows the whole table rather than the cell under the finger.
    if (landing.table) {
      const rect = landing.table.getBoundingClientRect()
      return bar(rect.bottom, rect.left, rect.right)
    }
    const boundary = landing.boundary
    if (boundary) {
      const rect = boundary.getBoundingClientRect()
      return bar(rect.top, rect.left, rect.right)
    }
    const block = landing.block?.getBoundingClientRect()
    if (block) return bar(block.bottom, block.left, block.right)
    const last = el.lastElementChild?.getBoundingClientRect() ?? frame
    return bar(last.bottom, frame.left, frame.right)
  }

  /**
   * Moves the photo to the pointer. On a line it joins the text exactly at the
   * caret; in a gap it becomes a line of its own at the nearest boundary.
   * Tables and code blocks keep their shape, so the photo goes next to them.
   */
  const dropAt = (img: HTMLImageElement, x: number, y: number) => {
    const el = elRef.current
    const landing = landingAt(x, y)
    if (!el || !landing) return
    const { range, boundary, table, inline } = landing
    const previous = img.parentElement

    if (inline && range) {
      range.insertNode(img)
    } else {
      const line = document.createElement('p')
      line.appendChild(img)
      if (table) table.after(line)
      else if (boundary) boundary.before(line)
      else el.append(line)
    }

    // The photo's old paragraph should not stay as a blank line. Lists and
    // table cells keep their shape, so only loose blocks are removed.
    if (
      previous &&
      previous !== el &&
      (previous.tagName === 'P' || previous.tagName === 'DIV') &&
      !hasContent(previous)
    )
      previous.remove()
  }

  /**
   * Drags the photo: a floating copy follows the finger, a line shows the
   * landing spot, and releasing inserts it there.
   */
  const beginMove = (
    img: HTMLImageElement,
    start?: { clientX: number; clientY: number },
  ) => {
    const rect = img.getBoundingClientRect()
    const ghost = img.cloneNode(true) as HTMLImageElement
    ghost.className = 'img-ghost'
    ghost.removeAttribute('width')
    ghost.style.width = `${rect.width}px`
    ghost.style.left = `${Math.round(rect.left)}px`
    ghost.style.top = `${Math.round(rect.top)}px`
    document.body.appendChild(ghost)
    img.style.opacity = '0.3'
    // The floating tools sit above the photo, right over the lines it is
    // dragged to; hide them (without unmounting the pressed grip) so the
    // caret lookup can reach the text below.
    setMoving(true)

    const follow = (x: number, y: number) => {
      ghost.style.left = `${Math.round(x - rect.width / 2)}px`
      ghost.style.top = `${Math.round(y - 64)}px`
      setDropLine(dropLineAt(landingAt(x, y)))
    }
    if (start) follow(start.clientX, start.clientY)

    const move = (pointer: PointerEvent) => follow(pointer.clientX, pointer.clientY)
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      ghost.remove()
      img.style.opacity = ''
      setDropLine(null)
      setMoving(false)
    }
    const cancel = () => {
      end()
      setBox(measure())
    }
    const finish = (pointer: PointerEvent) => {
      end()
      dropAt(img, pointer.clientX, pointer.clientY)
      clearImage()
      save()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
  }

  /** Pressing the already selected photo drags it directly with the finger. */
  const dragSelected = (img: HTMLImageElement, down: PointerEvent) => {
    const startX = down.clientX
    const startY = down.clientY
    const move = (pointer: PointerEvent) => {
      if (Math.hypot(pointer.clientX - startX, pointer.clientY - startY) < 8)
        return
      cleanup()
      beginMove(img, pointer)
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
  }

  const removeImage = () => {
    const img = imageEl.current
    if (!img) return
    img.remove()
    clearImage()
    save()
  }

  const push = () => {
    const el = elRef.current
    if (!el) return
    const markdown = htmlToMarkdown(el.innerHTML)
    if (markdown === last.current) return
    if (markdown.length > 100_000) {
      el.innerHTML = renderMarkdown(last.current)
      return
    }
    last.current = markdown
    onChange(markdown)
  }

  /**
   * Links the address just typed, right before the space or the new line that
   * ends it. The caret stays after the link, so typing goes on as usual.
   */
  const linkAddressAtCaret = () => {
    const el = elRef.current
    const selection = window.getSelection()
    if (!el || !selection || !selection.rangeCount || !selection.isCollapsed)
      return
    const range = selection.getRangeAt(0)
    const node = range.startContainer
    if (node.nodeType !== Node.TEXT_NODE || !el.contains(node)) return
    // An address inside an existing link is already clickable.
    if (node.parentElement?.closest('a')) return
    const found = bareUrlAt((node.textContent ?? '').slice(0, range.startOffset))
    // Punctuation after the address belongs to the sentence, not the link.
    if (!found || found.tail) return

    const link = document.createElement('a')
    link.href = bareUrlHref(found.url)
    link.target = '_blank'
    link.rel = 'noreferrer noopener'
    link.textContent = found.url

    const target = document.createRange()
    target.setStart(node, found.start)
    target.setEnd(node, found.start + found.url.length)
    target.deleteContents()
    target.insertNode(link)

    const caret = document.createRange()
    caret.setStartAfter(link)
    caret.collapse(true)
    selection.removeAllRanges()
    selection.addRange(caret)
  }

  /**
   * The checkboxes, [[links]] and web addresses are painted with innerHTML, so
   * React cannot
   * map a click on them back to this element's handlers. Native listeners on
   * the editor itself keep them working in every browser.
   */
  useEffect(() => {
    const el = elRef.current
    if (!el) return

    const setBox = (box: HTMLInputElement | undefined, checked: boolean) => {
      if (!box) return
      box.checked = checked
      box.nextElementSibling?.classList.toggle('done', checked)
    }

    const toggle = (box: HTMLInputElement) => {
      const boxes = [
        ...el.querySelectorAll<HTMLInputElement>(
          'li.task input[type="checkbox"]',
        ),
      ]
      const index = boxes.indexOf(box)
      if (index < 0) return
      const next = toggleTaskAt(last.current, index)
      if (next === last.current) return
      last.current = next
      const checked = !box.checked
      setBox(box, checked)
      handlers.current.onChange(next)
      // A late paint with an older body must not leave the box unchecked.
      requestAnimationFrame(() => {
        if (last.current !== next) return
        const live = el.querySelectorAll<HTMLInputElement>(
          'li.task input[type="checkbox"]',
        )[index]
        setBox(live, checked)
      })
    }

    const onPointerDown = (event: PointerEvent) => {
      press.current = { x: event.clientX, y: event.clientY }
      const target = event.target as HTMLElement | null
      const box = target?.closest(
        'li.task input[type="checkbox"]',
      ) as HTMLInputElement | null
      if (box) {
        // Keep the caret in the note and do the toggle before any blur repaint.
        event.preventDefault()
        if (handlers.current.readOnly) return
        toggle(box)
        return
      }
      const img = target?.closest('img') as HTMLImageElement | null
      if (img) {
        if (handlers.current.readOnly) return
        if (img.classList.contains('img--selected')) {
          // The selected photo is draggable right away; the editor scrolls
          // normally while it is not selected.
          event.preventDefault()
          dragSelected(img, event)
        }
        // An unselected photo keeps the browser's pan; onClick selects it.
        return
      }
      imageActions.current.clear()
    }

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      const box = target.closest('li.task input[type="checkbox"]')
      if (box) {
        // Mouse and touch are handled on pointerdown; this is the keyboard path.
        event.preventDefault()
        return
      }

      const img = target.closest('img') as HTMLImageElement | null
      if (img) {
        if (handlers.current.readOnly) return
        // Selecting on click keeps a scroll gesture starting on the photo a
        // scroll, not a grab of the photo.
        event.preventDefault()
        imageActions.current.select(img)
        return
      }

      // A link in the note opens like it does in the finished note; holding
      // Ctrl/Cmd/Shift/Alt keeps the click on the text so it can be edited.
      const address = target.closest('a[href]') as HTMLAnchorElement | null
      if (address) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return
        // Selecting the link's text by dragging ends on the link, and so does
        // releasing a drag that started elsewhere on it; neither opens it.
        if (draggedFrom(press.current, event)) return
        const selection = window.getSelection()
        if (selection && !selection.isCollapsed) return
        event.preventDefault()
        openAddress(address.getAttribute('href') ?? '')
        return
      }

      const link = target.closest('[data-note]')
      if (!link || !handlers.current.onOpenNote) return
      event.preventDefault()
      handlers.current.onOpenNote(link.getAttribute('data-note') ?? '')
    }

    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('click', onClick)
    return () => {
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('click', onClick)
    }
  }, [elRef])

  const tools = picked && box && !readOnly && (
    <>
      <div
        className={moving ? 'imgbar imgbar--hidden' : 'imgbar'}
        role="toolbar"
        aria-label={`Fotoğraf araçları: ${picked.alt || 'görsel'}`}
        style={{
          top: Math.max(8, box.top - 46),
          left: Math.max(8, Math.min(box.left, window.innerWidth - 250)),
        }}
        onPointerDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          title="Küçült"
          aria-label="Fotoğrafı küçült"
          onClick={() => setImageWidth(box.width * 0.85)}
        >
          −
        </button>
        <span className="imgbar__size">{Math.round(box.width)} px</span>
        <button
          type="button"
          title="Büyüt"
          aria-label="Fotoğrafı büyüt"
          onClick={() => setImageWidth(box.width * 1.18)}
        >
          +
        </button>
        <button
          type="button"
          className="imgbar__grip"
          title="Sürükleyerek başka satıra taşı"
          onPointerDown={(event) => {
            const img = imageEl.current
            if (!img) return
            event.preventDefault()
            event.stopPropagation()
            beginMove(img)
          }}
        >
          ⠿ Taşı
        </button>
        <button
          type="button"
          className="imgbar__danger"
          title="Fotoğrafı nottan kaldır"
          onClick={removeImage}
        >
          Sil
        </button>
      </div>
      <button
        type="button"
        className={moving ? 'img-resize img-resize--hidden' : 'img-resize'}
        title="Boyutlandır"
        aria-label="Fotoğrafı boyutlandır"
        style={{
          top: box.top + box.height - 14,
          left: box.left + box.width - 14,
        }}
        onPointerDown={startResize}
      />
    </>
  )

  return (
    <>
      <div
        ref={elRef}
        className="rich-input markdown"
        contentEditable={!readOnly}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Not metni"
        data-placeholder={placeholder}
        spellCheck
        onInput={push}
        onKeyDown={(event) => {
          if (handlers.current.readOnly || event.nativeEvent.isComposing) return
          // Before the space or the Enter lands, so the address becomes a
          // link and the character after it stays outside the link.
          if (event.key === ' ' || event.key === 'Enter') linkAddressAtCaret()
        }}
        onBlur={() => {
          if (readOnly) return
          push()
          // Repaint so the Markdown round-trip shows exactly what was saved.
          clearImage()
          paint()
        }}
        onPaste={(event) => {
          const html = event.clipboardData.getData('text/html')
          if (!html) return
          // Pasted screenshots as data URLs would bloat the note; attachments
          // are the supported path for images.
          const cleaned = html.replace(
            /<img[^>]*src="data:[^"]*"[^>]*>/gi,
            '',
          )
          event.preventDefault()
          document.execCommand('insertHTML', false, cleaned)
          push()
        }}
      />
      {tools && createPortal(tools, document.body)}
      {dropLine &&
        createPortal(
          <div
            className="img-drop"
            style={{
              top: dropLine.top,
              left: dropLine.left,
              width: dropLine.width,
              height: dropLine.height,
            }}
            aria-hidden="true"
          />,
          document.body,
        )}
    </>
  )
}
