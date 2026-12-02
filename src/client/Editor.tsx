import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Attachment, InkStroke, Note, NoteColor } from '../shared/types'
import { AttachmentStrip, useAttachments } from './Attachments'
import { VoiceInputModal } from './VoiceInput'
import { ShareLinksModal } from './ShareLinks'
import { ReminderModal } from './ReminderModal'
import {
  remindersAvailable,
  reminderFor,
  reminderLabel,
} from './reminders'
import { selectionMarkdown } from './blockSnippet'
import { desktop } from './desktop'
import {
  copyText,
  downloadBlob,
  downloadText,
  noteToMarkdown,
  noteToText,
  safeFilename,
  shareNote,
} from './export'
import { AiEditorModal } from './AiEditor'
import { VersionHistoryModal } from './History'
import { InkCanvas } from './InkCanvas'
import { INK_COLORS, INK_WIDTHS, inkToDataUrl } from './ink'
import { FONT_FAMILIES, renderMarkdown, wikiLinks } from './markdown'
import { noteSpacingStyle } from './noteSpacing'
import { RichBody } from './RichBody'
import type { AiProvider, NoteSpacing } from './prefs'
import type { NotesDesign } from '../shared/design'
import { fold, wordHits, type SearchLetters } from './search'
import { PAGE_TINTS, SheetStyleModal } from './SheetStyle'
import type { SyncStatus } from './useNotes'

const COLORS: { id: NoteColor; label: string }[] = [
  { id: 'none', label: 'Varsayılan' },
  { id: 'sand', label: 'Kum' },
  { id: 'rose', label: 'Gül' },
  { id: 'mint', label: 'Nane' },
  { id: 'sky', label: 'Gökyüzü' },
  { id: 'lilac', label: 'Lila' },
  { id: 'lemon', label: 'Limon' },
  { id: 'slate', label: 'Füme' },
]

/** Preset text colours; the note stores the hex value in a small marker. */
const TEXT_COLORS = [
  { label: 'Kırmızı', value: '#c0392b' },
  { label: 'Turuncu', value: '#d35400' },
  { label: 'Altın', value: '#b7791f' },
  { label: 'Yeşil', value: '#1e8449' },
  { label: 'Turkuaz', value: '#0e7490' },
  { label: 'Mavi', value: '#1f618d' },
  { label: 'Mor', value: '#6c3483' },
  { label: 'Pembe', value: '#a93262' },
  { label: 'Gri', value: '#5d6d7e' },
]

const TEXT_SIZE_MIN = 0.5
const TEXT_SIZE_MAX = 4

/** Word-like size list; values are px at the note's default size. */
const TEXT_SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32]

/** The page can be pulled back to half size, not only enlarged. */
const ZOOM_KEY = 'murekkep.editor-zoom'
const ZOOM_MIN = 0.5
const ZOOM_MAX = 1.5
const ZOOM_STEP = 0.1

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100))
}

function readZoom(): number {
  try {
    const raw = window.localStorage.getItem(ZOOM_KEY)
    if (raw === null) return 1
    const stored = Number(raw)
    return Number.isFinite(stored) && stored > 0 ? clampZoom(stored) : 1
  } catch {
    return 1
  }
}

/** The listed size closest to a computed px value. */
const nearestTextSize = (px: number): number =>
  TEXT_SIZES.reduce(
    (best, size) => (Math.abs(size - px) < Math.abs(best - px) ? size : best),
    TEXT_SIZES[0] ?? 16,
  )

type ToolIconName =
  | 'undo'
  | 'redo'
  | 'heading'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'highlight'
  | 'clear'
  | 'bullet'
  | 'numbered'
  | 'task'
  | 'quote'
  | 'code'
  | 'table'
  | 'link'
  | 'note'
  | 'find'
  | 'color'
  | 'pen'
  | 'marker'
  | 'eraser'
  | 'image'
  | 'pdf'
  | 'voice'
  | 'sidebar'
  | 'focus'
  | 'more'

/** The format sheet's four sections; every action belongs to exactly one. */
type FormatTab = 'text' | 'insert' | 'edit' | 'draw'

const FORMAT_TABS: { id: FormatTab; label: string }[] = [
  { id: 'text', label: 'Metin' },
  { id: 'insert', label: 'Ekle' },
  { id: 'edit', label: 'Düzenle' },
  { id: 'draw', label: 'Çizim' },
]

/** The compact, Word-style icon set used by the note toolbar. */
function ToolIcon({ name }: { name: ToolIconName }) {
  const line = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  const glyph = (
    text: string,
    style: {
      fontSize?: number
      fontWeight?: number
      fontFamily?: string
      fontStyle?: 'italic'
    } = {},
  ) => (
    <svg {...line} stroke="none">
      <text
        x="12"
        y="17.5"
        textAnchor="middle"
        fill="currentColor"
        fontFamily={style.fontFamily ?? "'Inter', Arial, sans-serif"}
        fontSize={style.fontSize ?? 17}
        fontWeight={style.fontWeight ?? 700}
        fontStyle={style.fontStyle}
      >
        {text}
      </text>
    </svg>
  )

  switch (name) {
    case 'sidebar':
      return (
        <svg {...line}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <path d="M9.5 4.5v15" />
        </svg>
      )
    case 'focus':
      return (
        <svg {...line}>
          <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9" />
          <path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9" />
          <path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15" />
          <path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" />
        </svg>
      )
    case 'undo':
      return (
        <svg {...line}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h9a6 6 0 0 1 0 12h-3" />
        </svg>
      )
    case 'redo':
      return (
        <svg {...line}>
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9h-9a6 6 0 0 0 0 12h3" />
        </svg>
      )
    case 'heading':
      return glyph('H', { fontFamily: 'Georgia, serif', fontSize: 16 })
    case 'bold':
      return glyph('B', { fontSize: 18, fontWeight: 800 })
    case 'italic':
      return glyph('I', {
        fontFamily: 'Georgia, serif',
        fontSize: 18,
        fontStyle: 'italic',
      })
    case 'underline':
      return (
        <svg {...line}>
          <text
            x="12"
            y="16"
            textAnchor="middle"
            fill="currentColor"
            fontFamily="'Inter', Arial, sans-serif"
            fontSize="16"
            fontWeight="700"
            stroke="none"
          >
            U
          </text>
          <path d="M6 21h12" />
        </svg>
      )
    case 'strike':
      return (
        <svg {...line}>
          <text
            x="12"
            y="17"
            textAnchor="middle"
            fill="currentColor"
            fontFamily="'Inter', Arial, sans-serif"
            fontSize="16"
            fontWeight="700"
            stroke="none"
          >
            S
          </text>
          <path d="M4 12h16" />
        </svg>
      )
    case 'highlight':
      return (
        <svg {...line}>
          <path d="m9 14 6-6 4 4-6 6z" />
          <path d="m9 14-4 4v3h3l4-4" />
          <path d="M14 20h6" />
        </svg>
      )
    case 'clear':
      return (
        <svg {...line}>
          <path d="m6 18 9-9 4 4-7 7H8z" />
          <path d="M4 21h16" />
          <path d="M10 9 5 4" />
        </svg>
      )
    case 'bullet':
      return (
        <svg {...line}>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'numbered':
      return (
        <svg {...line}>
          <path d="M10 6h10M10 12h10M10 18h10" />
          <text x="4.5" y="8" fill="currentColor" fontSize="7" fontWeight="700" stroke="none">1</text>
          <text x="4.5" y="14" fill="currentColor" fontSize="7" fontWeight="700" stroke="none">2</text>
          <text x="4.5" y="20" fill="currentColor" fontSize="7" fontWeight="700" stroke="none">3</text>
        </svg>
      )
    case 'task':
      return (
        <svg {...line}>
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="m8 12 2.5 2.5L16 9" />
        </svg>
      )
    case 'quote':
      return (
        <svg {...line} stroke="none">
          <text
            x="12"
            y="20"
            textAnchor="middle"
            fill="currentColor"
            fontFamily="Georgia, serif"
            fontSize="27"
            fontWeight="700"
          >
            “
          </text>
        </svg>
      )
    case 'code':
      return (
        <svg {...line}>
          <path d="m9 7-5 5 5 5M15 7l5 5-5 5" />
        </svg>
      )
    case 'table':
      return (
        <svg {...line}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <path d="M3.5 10h17M9 10v9M15 10v9" />
        </svg>
      )
    case 'link':
      return (
        <svg {...line}>
          <path d="M10 13a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11 6.2" />
          <path d="M14 11a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.6-1.6" />
        </svg>
      )
    case 'note':
      return (
        <svg {...line}>
          <path d="M6 3.5h8l4 4V20H6z" />
          <path d="M14 3.5v4h4" />
          <path d="M9 12h6M9 15.5h4" />
        </svg>
      )
    case 'find':
      return (
        <svg {...line}>
          <circle cx="10.5" cy="10.5" r="6" />
          <path d="m15 15 5 5" />
        </svg>
      )
    case 'color':
      return (
        <svg {...line}>
          <text
            x="12"
            y="15"
            textAnchor="middle"
            fill="currentColor"
            fontFamily="'Inter', Arial, sans-serif"
            fontSize="16"
            fontWeight="700"
            stroke="none"
          >
            A
          </text>
          <path d="M5 21h14" strokeWidth="2.4" />
        </svg>
      )
    case 'pen':
      return (
        <svg {...line}>
          <path d="m4 20 1-4.5L15.5 5l3.5 3.5L8.5 19z" />
          <path d="m13.5 7 3.5 3.5" />
        </svg>
      )
    case 'marker':
      return (
        <svg {...line}>
          <path d="m7 16.5 6.5-6.5 4 4-6.5 6.5H8z" />
          <path d="M11 20.5h9" strokeWidth="2.4" />
        </svg>
      )
    case 'eraser':
      return (
        <svg {...line}>
          <path d="M14 4.5 4.8 13.7a2 2 0 0 0 0 2.8l2.7 2.7a2 2 0 0 0 2.8 0L19.5 10z" />
          <path d="m9.5 9 5.5 5.5" />
        </svg>
      )
    case 'image':
      return (
        <svg {...line}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <circle cx="8.5" cy="10" r="1.5" />
          <path d="m5 18 5-5 4 4 2-2 4 4" />
        </svg>
      )
    case 'pdf':
      return (
        <svg {...line}>
          <path d="M13.5 3.5h-7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V9z" />
          <path d="M13.5 3.5V9h5" />
          <path d="M9 13h6M9 16.5h4" />
        </svg>
      )
    case 'voice':
      return (
        <svg {...line}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />
        </svg>
      )
    case 'more':
      return (
        <svg {...line}>
          <circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none" />
        </svg>
      )
  }
}

type ViewId = 'note' | 'ink'

/** One formatted view: the note looks like the preview while you edit it. */
const VIEWS: { id: ViewId; label: string }[] = [
  { id: 'note', label: 'Not' },
  { id: 'ink', label: 'Çizim' },
]

/** Word-like line spacing presets; `normal` is the shipped default. */
const LINE_SPACINGS: { id: NoteSpacing; label: string; hint: string }[] = [
  { id: 'tight', label: 'Sıkı', hint: '1,15 satır · paragraflar bitişik' },
  { id: 'normal', label: 'Normal', hint: '1,35 satır · varsayılan' },
  { id: 'relaxed', label: 'Geniş', hint: '1,6 satır · daha ferah' },
  { id: 'double', label: 'Çift', hint: '2 satır · Word’deki çift aralık' },
]

type Props = {
  /** Classic keeps the editorial bar; Modern lays out the grouped tool desk. */
  design?: NotesDesign
  note: Note
  /** A query handed over from the all-notes search panel. */
  initialFind?: string
  status: SyncStatus
  penOnly: boolean
  onPenOnlyChange: (value: boolean) => void
  onBack: () => void
  onChange: (
    patch: Partial<Note>,
    options?: { forceVersion?: boolean },
  ) => void
  onPurge: () => void
  onToast: (message: string) => void
  /** Saves the current selection as a reusable block. */
  onSaveBlock: (text: string) => void
  autoContrast: boolean
  /** Shared-letter threshold for the find bar's similar words. */
  searchLetters: SearchLetters
  onSearchLetters: (value: SearchLetters) => void
  /** Note body line spacing; the Biçim panel's last row changes it. */
  lineSpacing: NoteSpacing
  onLineSpacing: (value: NoteSpacing) => void
  aiProvider: AiProvider
  /** Every live note, so [[links]] and backlinks can be resolved. */
  notes: Note[]
  onOpenNote: (id: string) => void
  /** Opens the note named in a [[link]], creating it when it does not exist. */
  onOpenLink: (title: string) => void
  /** Focus mode hides the shell's side panels as well as the editor bar. */
  zen: boolean
  onZenChange: (value: boolean) => void
  /** Shown only while the note list is hidden, to bring it back. */
  onShowList?: () => void
  /** Modern phone shell: opens the notebook shelf over the page. */
  onOpenLibrary?: () => void
}

function Popover({
  label,
  title,
  wide = false,
  ariaLabel,
  className,
  children,
}: {
  label: React.ReactNode
  title: string
  wide?: boolean
  /** Icon-only triggers still need a stable accessible name. */
  ariaLabel?: string
  /** Lets the editor strip place one trigger (the colour dot) first. */
  className?: string
  children: (close: () => void) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div
      className={['popover-host', className].filter(Boolean).join(' ')}
      ref={host}
    >
      <button
        type="button"
        className={wide ? 'icon-btn icon-btn--wide' : 'icon-btn'}
        title={title}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </button>
      {open && <div className="popover">{children(() => setOpen(false))}</div>}
    </div>
  )
}

/** Searchable note picker for [[links]]; safer than a free-text prompt. */
function LinkPicker({
  notes,
  onPick,
  onClose,
}: {
  notes: Note[]
  onPick: (title: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const needle = fold(query.trim())
  const matches = useMemo(() => {
    const unique = new Map<string, Note>()
    for (const note of notes) {
      if (note.deleted) continue
      const title = note.title.trim()
      if (!title) continue
      const key = fold(title)
      if (!unique.has(key)) unique.set(key, note)
    }
    return [...unique.values()]
      .filter((note) => !needle || fold(note.title).includes(needle))
      .sort((left, right) =>
        left.title.localeCompare(right.title, 'tr'),
      )
      .slice(0, 10)
  }, [needle, notes])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const typed = query.trim()
  const exact = matches.some(
    (note) => fold(note.title.trim()) === fold(typed),
  )

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Not bağlantısı">
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card link-picker">
        <header className="modal__head">
          <h2>Nota bağlan</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Kapat">
            ×
          </button>
        </header>
        <div className="modal__body">
          <input
            className="link-picker__search"
            autoFocus
            value={query}
            placeholder="Not adı ara…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                const pick = matches[0]?.title.trim() || typed
                if (pick) onPick(pick)
              }
            }}
          />
          <div className="link-picker__list">
            {matches.map((note) => (
              <button
                key={note.id}
                type="button"
                onClick={() => onPick(note.title.trim())}
              >
                <span>{note.title.trim()}</span>
                <small>{note.folder || 'Not'}</small>
              </button>
            ))}
            {typed && !exact && (
              <button
                type="button"
                className="link-picker__new"
                onClick={() => onPick(typed)}
              >
                <span>“{typed}” adlı yeni not oluştur</span>
                <small>Bağlantı yeni nota gider</small>
              </button>
            )}
            {!matches.length && !typed && (
              <p className="ai-note">Henüz bağlanacak bir not yok.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function NoteEditor({
  design = 'classic',
  note,
  initialFind = '',
  status,
  penOnly,
  onPenOnlyChange,
  onBack,
  onChange,
  onPurge,
  onToast,
  onSaveBlock,
  autoContrast,
  searchLetters,
  onSearchLetters,
  lineSpacing,
  onLineSpacing,
  aiProvider,
  notes,
  onOpenNote,
  onOpenLink,
  zen,
  onZenChange,
  onShowList,
  onOpenLibrary,
}: Props) {
  const modern = design === 'modern'
  const [view, setView] = useState<ViewId>(
    note.ink.length && !note.body ? 'ink' : 'note',
  )
  const [revision, setRevision] = useState(0)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [tagDraft, setTagDraft] = useState('')
  const [inkTool, setInkTool] = useState<'pen' | 'marker' | 'eraser'>('pen')
  const [inkColor, setInkColor] = useState(INK_COLORS[0]!)
  const [inkWidth, setInkWidth] = useState(INK_WIDTHS[1]!.value)
  const [redo, setRedo] = useState<InkStroke[]>([])
  const [printInk, setPrintInk] = useState<string | undefined>(undefined)
  const [uploading, setUploading] = useState(false)
  const [findOpen, setFindOpen] = useState(() => Boolean(initialFind.trim()))
  const [findQuery, setFindQuery] = useState(initialFind)
  const [findReplace, setFindReplace] = useState('')
  const [findAt, setFindAt] = useState(0)
  const [colorOpen, setColorOpen] = useState(false)
  const [pageColorOpen, setPageColorOpen] = useState(false)
  const [formatOpen, setFormatOpen] = useState(false)
  const [formatTab, setFormatTab] = useState<FormatTab>('text')
  // The phone keeps one primary rail; page/export actions live behind this
  // menu instead of taking a permanent second row.
  const [barMenuOpen, setBarMenuOpen] = useState(false)
  const [zoomOpen, setZoomOpen] = useState(false)
  const [textSize, setTextSize] = useState(16)
  const [fontChoice, setFontChoice] = useState('inter')
  /** Text offsets survive the editor's blur repaint (native colour picker). */
  const savedSelection = useRef<{ start: number; end: number } | null>(null)
  const pickingColor = useRef(false)
  const undoSteps = useRef<string[]>([])
  const redoSteps = useRef<string[]>([])
  const lastHistoryPush = useRef(0)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  const titleRef = useRef<HTMLTextAreaElement>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  // The title wraps on phones and grows with its text instead of hiding the
  // end behind a horizontal scroll. The browser field-sizing rule is the fast
  // path; this keeps older Android WebViews in sync too.
  useEffect(() => {
    const field = titleRef.current
    if (!field) return
    const fit = () => {
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [note.id, note.title])

  // Keep the two selectors showing the run at the caret, like Word's ribbon.
  useEffect(() => {
    if (view !== 'note') return
    const readCaret = () => {
      const element = bodyRef.current
      const selection = window.getSelection()
      if (!element || !selection?.rangeCount) return
      const node = selection.anchorNode
      if (!node || !element.contains(node)) return
      const base = Number.parseFloat(getComputedStyle(element).fontSize) || 15.5
      const holder = node instanceof Element ? node : node.parentElement
      const current = holder
        ? Number.parseFloat(getComputedStyle(holder).fontSize) || base
        : base
      setTextSize(nearestTextSize(current))
      setFontChoice(holder?.closest<HTMLElement>('[data-ff]')?.dataset.ff ?? 'inter')
    }
    document.addEventListener('selectionchange', readCaret)
    return () => document.removeEventListener('selectionchange', readCaret)
  }, [view])
  /** Selection survives the menu click, which moves focus away from the body. */
  const selectedText = useRef('')
  const findRef = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const pdfInput = useRef<HTMLInputElement>(null)
  const locked = note.deleted
  const [panel, setPanel] = useState<
    'style' | 'color' | 'history' | 'ai' | null
  >(
    null,
  )
  /** When set, the AI modal edits only this range instead of the whole note. */
  const [aiScope, setAiScope] = useState<{
    start: number
    end: number
    text: string
  } | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [reminderOpen, setReminderOpen] = useState(false)
  const [zoom, setZoom] = useState(readZoom)
  const zoomScrollRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(zoom)
  const zoomAnchorRef = useRef<{
    top: number
    left: number
    scale: number
  } | null>(null)
  const [sourceMode, setSourceMode] = useState(() => {
    try {
      return window.localStorage.getItem('murekkep.source-mode') === '1'
    } catch {
      return false
    }
  })
  const sourceRef = useRef<HTMLTextAreaElement>(null)
  const sourceSelection = useRef<{ start: number; end: number } | null>(null)
  const styled = note.template !== 'blank' || note.pageColor !== 'default'

  const { attachments, upload, remove } = useAttachments(
    note.id,
    true,
    onToast,
  )

  useEffect(() => {
    selectedText.current = ''
    savedSelection.current = null
    sourceSelection.current = null
    setAiScope(null)
  }, [note.id])

  useEffect(() => {
    const remember = () => {
      const selection = window.getSelection()
      const element = bodyRef.current
      if (
        !element ||
        !selection ||
        selection.isCollapsed ||
        !selection.rangeCount
      )
        return
      const range = selection.getRangeAt(0)
      if (!element.contains(range.commonAncestorContainer)) return
      const offsets = offsetsOf(range)
      if (offsets) savedSelection.current = offsets
      const text = selection.toString().trim()
      if (text) selectedText.current = text
    }
    document.addEventListener('selectionchange', remember)
    return () => document.removeEventListener('selectionchange', remember)
  }, [])

  const runPrint = () => {
    if (desktop) {
      desktop.print()
      return
    }
    try {
      window.print()
    } catch {
      onToast('Tarayıcı yazdırma penceresini engelledi. PDF olarak indirebilirsin.')
    }
  }

  /**
   * Builds the print sheet first, then asks for the dialog in the same click.
   * Embedded previews can block the dialog silently; the sheet stays open with
   * its own Print and PDF actions instead of the button doing nothing.
   */
  const startPrint = () => {
    flushSync(() => setPrintInk(note.ink.length ? inkToDataUrl(note.ink) : ''))
    runPrint()
  }

  const startPrintRef = useRef(startPrint)
  startPrintRef.current = startPrint

  useEffect(() => {
    const onPrint = () => startPrintRef.current()
    window.addEventListener('murekkep:print', onPrint)
    return () => window.removeEventListener('murekkep:print', onPrint)
  }, [])

  /** A real PDF file, built in the browser; works without a print dialog. */
  const exportPdf = async () => {
    if (pdfBusy) return
    if (desktop) {
      setPrintInk(note.ink.length ? inkToDataUrl(note.ink) : '')
      return
    }
    setPdfBusy(true)
    onToast('PDF hazırlanıyor…')
    try {
      const { buildNotePdf } = await import('./pdf')
      // The sheet uses the editor's own punto as its body size.
      const editorPx =
        Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            '--editor-size',
          ),
        ) || 15.5
      const blob = await buildNotePdf(
        note,
        attachments,
        note.ink.length ? inkToDataUrl(note.ink) : undefined,
        1,
        true,
        lineSpacing,
        editorPx,
      )
      downloadBlob(safeFilename(note, 'pdf'), blob)
      onToast('PDF indirildi')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : 'PDF oluşturulamadı')
    } finally {
      setPdfBusy(false)
    }
  }

  const changeZoom = (next: number) => {
    const value = clampZoom(next)
    if (value === zoom) return
    const scroll = zoomScrollRef.current
    if (scroll) {
      // Keep the same passage under the reader's eye when the page scales.
      zoomAnchorRef.current = {
        top: scroll.scrollTop,
        left: scroll.scrollLeft,
        scale: value / zoom,
      }
    }
    setZoom(value)
    try {
      window.localStorage.setItem(ZOOM_KEY, String(value))
    } catch {
      // A blocked storage must not block zooming.
    }
  }

  useLayoutEffect(() => {
    zoomRef.current = zoom
    const anchor = zoomAnchorRef.current
    const scroll = zoomScrollRef.current
    if (!anchor || !scroll) return
    zoomAnchorRef.current = null
    scroll.scrollTop = anchor.top * anchor.scale
    scroll.scrollLeft = anchor.left * anchor.scale
  }, [zoom])

  // Two fingers on the page pull it back or push it closer. One finger still
  // scrolls normally; only a genuine two-touch gesture is intercepted.
  useEffect(() => {
    const surface = zoomScrollRef.current
    if (!surface) return
    const scroll = surface

    let pinch: {
      distance: number
      zoom: number
      top: number
      left: number
      last: number
    } | null = null
    const distance = (touches: TouchList) =>
      Math.hypot(
        touches[0]!.clientX - touches[1]!.clientX,
        touches[0]!.clientY - touches[1]!.clientY,
      )
    const start = (event: TouchEvent) => {
      if (event.touches.length !== 2) return
      event.preventDefault()
      pinch = {
        distance: distance(event.touches),
        zoom: zoomRef.current,
        top: scroll.scrollTop,
        left: scroll.scrollLeft,
        last: zoomRef.current,
      }
      zoomAnchorRef.current = null
    }
    const move = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const next = clampZoom(
        pinch.zoom * (distance(event.touches) / pinch.distance),
      )
      if (Math.abs(next - pinch.last) < 0.01) return
      pinch.last = next
      zoomAnchorRef.current = {
        top: pinch.top,
        left: pinch.left,
        scale: next / pinch.zoom,
      }
      setZoom(next)
    }
    const end = (event: TouchEvent) => {
      if (event.touches.length >= 2 || !pinch) return
      const value = pinch.last
      pinch = null
      try {
        window.localStorage.setItem(ZOOM_KEY, String(value))
      } catch {
        // A blocked storage must not block zooming.
      }
    }
    surface.addEventListener('touchstart', start, { passive: false })
    surface.addEventListener('touchmove', move, { passive: false })
    surface.addEventListener('touchend', end)
    surface.addEventListener('touchcancel', end)
    return () => {
      surface.removeEventListener('touchstart', start)
      surface.removeEventListener('touchmove', move)
      surface.removeEventListener('touchend', end)
      surface.removeEventListener('touchcancel', end)
    }
  }, [])

  const toggleZen = (next: boolean) => {
    onZenChange(next)
    try {
      if (next) void document.documentElement.requestFullscreen?.()
      else if (document.fullscreenElement) void document.exitFullscreen()
    } catch {
      // Fullscreen is a bonus; the compact layout still applies.
    }
  }

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) onZenChange(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [onZenChange])

  // The parent can end focus mode too (closing the note, the shell shortcut),
  // and the browser window must not stay fullscreen behind the panels.
  useEffect(() => {
    if (!zen && document.fullscreenElement) void document.exitFullscreen()
  }, [zen])

  useEffect(() => {
    if (!note.title && !note.body && !note.ink.length) titleRef.current?.focus()
    // The editor is keyed by note id, so this runs once per note.
  }, [])

  useEffect(() => {
    if (printInk === undefined) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPrintInk(undefined)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [printInk])

  const words = note.body.trim() ? note.body.trim().split(/\s+/).length : 0
  /** A quiet reading estimate for the status line; 200 words a minute. */
  const readMinutes = Math.max(1, Math.round(words / 200))

  const matches = useMemo(() => {
    if (!findQuery) return [] as number[]
    const haystack = note.body.toLocaleLowerCase('tr')
    const needle = findQuery.toLocaleLowerCase('tr')
    const found: number[] = []
    let index = haystack.indexOf(needle)
    while (index !== -1) {
      found.push(index)
      index = haystack.indexOf(needle, index + Math.max(1, needle.length))
    }
    return found
  }, [note.body, findQuery])

  const refreshHistory = () => {
    setCanUndo(undoSteps.current.length > 0)
    setCanRedo(redoSteps.current.length > 0)
  }

  /**
   * Saves the previous body before a change. Typing within a short pause is
   * grouped, so one undo removes a whole burst instead of a single letter.
   */
  const commitBody = (next: string, force = false) => {
    const prev = note.body
    if (next === prev) return
    const now = Date.now()
    if (force || now - lastHistoryPush.current > 650) {
      undoSteps.current.push(prev)
      if (undoSteps.current.length > 40) undoSteps.current.shift()
      lastHistoryPush.current = now
    }
    redoSteps.current = []
    refreshHistory()
    onChange({ body: next })
  }

  const undoBody = () => {
    const previous = undoSteps.current.pop()
    if (previous === undefined) return
    redoSteps.current.push(note.body)
    lastHistoryPush.current = 0
    refreshHistory()
    onChange({ body: previous })
    setRevision((value) => value + 1)
  }

  const redoBody = () => {
    const next = redoSteps.current.pop()
    if (next === undefined) return
    undoSteps.current.push(note.body)
    lastHistoryPush.current = 0
    refreshHistory()
    onChange({ body: next })
    setRevision((value) => value + 1)
  }

  /** Opens the AI panel for the whole note or for the current selection. */
  const openAi = (selectionOnly: boolean) => {
    if (!selectionOnly) {
      setAiScope(null)
      setPanel('ai')
      return
    }

    if (sourceMode) {
      const picked = sourceSelection.current
      const text = picked
        ? note.body.slice(picked.start, picked.end)
        : ''
      if (!picked || !text.trim()) {
        onToast('Önce AI ile düzenlenecek metni seç.')
        return
      }
      setAiScope({ ...picked, text })
    } else {
      const saved = savedSelection.current
      const text = selectedText.current.trim()
      if (!saved || !text) {
        onToast('Önce AI ile düzenlenecek metni seç.')
        return
      }
      setAiScope({ ...saved, text })
    }
    setPanel('ai')
  }

  /** Writes the AI result back to the whole note or just the saved range. */
  const applyAi = (text: string) => {
    if (!aiScope) {
      // Force a history step so one tap of Geri al restores the note.
      commitBody(text, true)
      setRevision((value) => value + 1)
    } else if (sourceMode) {
      commitBody(
        note.body.slice(0, aiScope.start) +
          text +
          note.body.slice(aiScope.end),
        true,
      )
      setRevision((value) => value + 1)
    } else {
      const element = bodyRef.current
      const range = element ? rangeFromOffsets(element, aiScope) : null
      if (!element || !range) {
        onToast('Seçim kayboldu; metni yeniden seçip dene.')
        return
      }
      element.focus()
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      document.execCommand('insertHTML', false, renderMarkdown(text))
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setPanel(null)
    setAiScope(null)
    onToast('AI düzenlemesi uygulandı')
  }

  /** Links this note makes, with a target id when the note already exists. */
  const outgoing = useMemo(() => {
    const byTitle = new Map<string, Note>()
    for (const item of notes) {
      if (item.deleted || !item.title.trim()) continue
      const key = fold(item.title.trim())
      if (!byTitle.has(key)) byTitle.set(key, item)
    }
    return wikiLinks(note.body).map((name) => {
      const target = byTitle.get(fold(name.trim()))
      return { name, target }
    })
  }, [note.body, notes])

  /** Notes that link here through [[this note's title]]. */
  const backlinks = useMemo(() => {
    const own = fold(note.title.trim())
    if (!own) return []
    return notes.filter(
      (item) =>
        !item.deleted &&
        item.id !== note.id &&
        wikiLinks(item.body).some((link) => fold(link.trim()) === own),
    )
  }, [notes, note.id, note.title])

  /** Near spellings in this note, so a typo still finds the right words. */
  const similar = useMemo(() => {
    const needle = findQuery.trim()
    if (needle.length < searchLetters || /\s/.test(needle)) return []
    const map = new Map<string, { word: string; count: number; score: number }>()
    for (const hit of wordHits(note.body, needle, 2000, searchLetters)) {
      const key = fold(hit.word)
      if (key === fold(needle)) continue
      const current = map.get(key)
      if (current) current.count += 1
      else map.set(key, { word: hit.word, count: 1, score: hit.score })
    }
    return [...map.values()]
      .sort(
        (left, right) =>
          right.score - left.score || right.count - left.count,
      )
      .slice(0, 8)
  }, [note.body, findQuery, searchLetters])

  useEffect(() => {
    if (!initialFind.trim()) return
    window.requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
    // Only on mount: the all-notes search handed us its query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openFind = () => {
    setView('note')
    setFindOpen(true)
    window.requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
  }

  const focusBody = () => {
    setView('note')
    window.requestAnimationFrame(() => bodyRef.current?.focus())
  }

  const esc = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')

  /** Runs a formatting command on the live editor and saves the result. */
  const command = (name: string, value?: string) => {
    setView('note')
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      // Toolbar taps can blur the note on touch devices; restore the range the
      // toolbar remembered before the command so bold can toggle back off.
      ensureSelection()
      element.focus()
      document.execCommand(name, false, value)
      rememberSelection()
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  const offsetsOf = (range: Range) => {
    const element = bodyRef.current
    if (!element || !element.contains(range.commonAncestorContainer)) return null
    const before = range.cloneRange()
    before.selectNodeContents(element)
    before.setEnd(range.startContainer, range.startOffset)
    const start = before.toString().length
    return { start, end: start + range.toString().length }
  }

  /** Keeps the selected text alive while the colour picker has focus. */
  const rememberSelection = () => {
    const selection = window.getSelection()
    if (!selection?.rangeCount) return
    const offsets = offsetsOf(selection.getRangeAt(0))
    if (offsets) savedSelection.current = offsets
  }

  const rangeFromOffsets = (
    element: HTMLElement,
    saved: { start: number; end: number },
  ) => {
    const range = document.createRange()
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let position = 0
    let startNode: Node | null = null
    let endNode: Node | null = null
    let startOffset = 0
    let endOffset = 0
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0
      // An exact block boundary belongs to the next text run, not the end of
      // the previous heading or list item.
      if (!startNode && saved.start < position + length) {
        startNode = node
        startOffset = Math.max(0, saved.start - position)
      }
      if (!endNode && saved.end <= position + length) {
        endNode = node
        endOffset = Math.max(0, saved.end - position)
        break
      }
      position += length
    }
    if (!startNode || !endNode) return null
    range.setStart(startNode, startOffset)
    range.setEnd(endNode, endOffset)
    return range
  }

  const restoreSelection = () => {
    const element = bodyRef.current
    const saved = savedSelection.current
    if (!element || !saved) return false
    const range = rangeFromOffsets(element, saved)
    if (!range) return false
    element.focus()
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return true
  }

  /**
   * A native picker on a phone blurs the note and the highlight goes away, so a
   * size or font change would land on a collapsed caret and change nothing.
   * Put back the text the toolbar was aimed at whenever the live selection no
   * longer holds it.
   */
  const ensureSelection = () => {
    const element = bodyRef.current
    const live = window.getSelection()
    const keeps =
      !!element &&
      !!live?.rangeCount &&
      !live.isCollapsed &&
      element.contains(live.anchorNode)
    if (!keeps) restoreSelection()
  }

  /** Removes colour wrappers inside the selection, leaving bold and links. */
  const clearSelectionColor = (clearSize = false, clearFont = false) => {
    const element = bodyRef.current
    const selection = window.getSelection()
    if (!element || !selection?.rangeCount) return
    const range = selection.getRangeAt(0)
    if (range.collapsed || !element.contains(range.commonAncestorContainer))
      return
    const fragment = range.extractContents()
    for (const node of fragment.querySelectorAll<HTMLElement>('font, span')) {
      if (node.tagName === 'FONT') node.removeAttribute('color')
      else {
        node.style.color = ''
        if (clearSize) {
          delete node.dataset.ts
          node.style.fontSize = ''
        }
        if (clearFont) {
          delete node.dataset.ff
          node.style.fontFamily = ''
        }
        if (!node.getAttribute('style')) node.removeAttribute('style')
      }
    }
    range.insertNode(fragment)
  }

  /** Applies a text colour to the selection; null restores the default ink. */
  const applyTextColor = (color: string | null) => {
    setView('note')
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      element.focus()
      const live = window.getSelection()
      // The native colour dialog blurs the note and repaints it, so the
      // remembered text has to be selected again before colouring.
      if (pickingColor.current) {
        pickingColor.current = false
        restoreSelection()
      } else if (!live?.rangeCount || !element.contains(live.anchorNode)) {
        restoreSelection()
      }
      const selection = window.getSelection()
      if (!selection?.rangeCount || selection.isCollapsed) {
        onToast('Önce renklendirilecek metni seç')
        return
      }
      if (color) document.execCommand('foreColor', false, color)
      else clearSelectionColor()
      rememberSelection()
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  /** The inline size of the text run that holds the selection's start. */
  const sizeAt = (root: HTMLElement, node: Node | null): number => {
    const base = Number.parseFloat(getComputedStyle(root).fontSize)
    const target = node instanceof Element ? node : node?.parentElement ?? null
    const current = target
      ? Number.parseFloat(getComputedStyle(target).fontSize)
      : base
    if (!Number.isFinite(base) || !Number.isFinite(current) || base <= 0)
      return 1
    return Math.min(TEXT_SIZE_MAX, Math.max(TEXT_SIZE_MIN, current / base))
  }

  /** The locally relative font size that produces `value` at `context`. */
  const localSize = (
    root: HTMLElement,
    context: Element | null,
    value: number,
  ): number => {
    const base = Number.parseFloat(getComputedStyle(root).fontSize) || 15.5
    const current = context
      ? Number.parseFloat(getComputedStyle(context).fontSize) || base
      : base
    return Math.round(((base * value) / current) * 1000) / 1000
  }

  /** An empty, sized run at the caret: the next typed characters inherit it. */
  const placeCaret = (element: HTMLElement, value: number) => {
    const selection = window.getSelection()
    if (!selection) return
    const range = selection.rangeCount ? selection.getRangeAt(0) : null
    const anchor = range?.startContainer ?? null
    const context =
      anchor instanceof Element ? anchor : anchor?.parentElement ?? element
    const local = localSize(element, context, value)
    const marker = document.createElement('span')
    marker.dataset.ts = String(local)
    marker.style.fontSize = `${local}em`
    const text = document.createTextNode('\u200b')
    marker.appendChild(text)
    if (range && element.contains(range.commonAncestorContainer)) {
      range.insertNode(marker)
    } else {
      element.append(marker)
    }
    const caret = document.createRange()
    caret.setStart(text, 1)
    caret.collapse(true)
    selection.removeAllRanges()
    selection.addRange(caret)
    rememberSelection()
  }

  /**
   * Word-like numeric size: the number is px at the note's base size and is
   * applied only to the selected runs (or to the next text typed at the
   * caret). Sizes stay inline in the note as {size:1.2}…{/size}, so they
   * survive a reload, sync and the PDF/print paths. The note's own font size
   * never changes.
   */
  const applyTextSize = (targetPx: number) => {
    const rootPx =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          '--editor-size',
        ),
      ) || 15.5
    const ratio = (value: number) =>
      Math.round(Math.min(TEXT_SIZE_MAX, Math.max(TEXT_SIZE_MIN, value)) * 1000) /
      1000

    if (sourceMode) {
      const field = sourceRef.current
      if (!field) return
      const start = field.selectionStart
      const end = field.selectionEnd
      if (start === end) {
        field.focus()
        return
      }
      const next = ratio(targetPx / rootPx)
      const open = `{size:${next}}`
      const close = '{/size}'
      commitBody(
        note.body.slice(0, start) +
          open +
          note.body.slice(start, end) +
          close +
          note.body.slice(end),
        true,
      )
      window.requestAnimationFrame(() => {
        field.focus()
        field.setSelectionRange(start + open.length, end + open.length)
      })
      return
    }

    setView('note')
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      ensureSelection()
      const selection = window.getSelection()
      let range = selection?.rangeCount ? selection.getRangeAt(0) : null
      if (range && !element.contains(range.commonAncestorContainer)) range = null
      const base = Number.parseFloat(getComputedStyle(element).fontSize) || rootPx
      const next = ratio(targetPx / base)
      // Focus after the range is captured: focusing a control earlier can
      // collapse the remembered selection before it is applied.
      element.focus()

      if (!range || range.collapsed) {
        placeCaret(element, next)
        element.dispatchEvent(new Event('input', { bubbles: true }))
        return
      }

      // Wrap each text run separately: this keeps paragraph/list structure
      // intact when the selection crosses several blocks. Each marker is
      // relative to the run's own context (heading, nested size, list…).
      const segments: { node: Text; start: number; end: number }[] = []
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text
        if (!range.intersectsNode(text)) continue
        const start = text === range.startContainer ? range.startOffset : 0
        const end = text === range.endContainer ? range.endOffset : text.data.length
        if (start < end) segments.push({ node: text, start, end })
      }
      let first: HTMLElement | null = null
      let last: HTMLElement | null = null
      for (const segment of segments) {
        let node = segment.node
        if (segment.end < node.data.length) node.splitText(segment.end)
        if (segment.start > 0) node = node.splitText(segment.start) as Text
        const local = localSize(element, node.parentElement ?? element, next)
        const wrapper = document.createElement('span')
        wrapper.dataset.ts = String(local)
        wrapper.style.fontSize = `${local}em`
        node.parentNode?.insertBefore(wrapper, node)
        wrapper.append(node)
        if (!first) first = wrapper
        last = wrapper
      }
      if (first && last) {
        const keep = document.createRange()
        keep.setStartBefore(first)
        keep.setEndAfter(last)
        selection?.removeAllRanges()
        selection?.addRange(keep)
        rememberSelection()
      }
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  /**
   * Word-like font name: wraps the selection in a span with the chosen stack.
   * The Markdown keeps only the family id ({font:times}), never raw CSS, so a
   * note cannot inject a font stack of its own.
   */
  const applyFontFamily = (id: string) => {
    const family = FONT_FAMILIES.find((item) => item.id === id)
    if (!family) return

    if (sourceMode) {
      const field = sourceRef.current
      if (!field) return
      const start = field.selectionStart
      const end = field.selectionEnd
      if (start === end) {
        field.focus()
        return
      }
      const open = `{font:${family.id}}`
      const close = '{/font}'
      commitBody(
        note.body.slice(0, start) +
          open +
          note.body.slice(start, end) +
          close +
          note.body.slice(end),
        true,
      )
      window.requestAnimationFrame(() => {
        field.focus()
        field.setSelectionRange(start + open.length, end + open.length)
      })
      return
    }

    setView('note')
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      ensureSelection()
      const selection = window.getSelection()
      let range = selection?.rangeCount ? selection.getRangeAt(0) : null
      if (range && !element.contains(range.commonAncestorContainer)) range = null
      element.focus()

      if (!range || range.collapsed) {
        // An empty mark at the caret: the next characters inherit the font.
        const marker = document.createElement('span')
        marker.dataset.ff = family.id
        marker.style.fontFamily = family.stack
        const text = document.createTextNode('\u200b')
        marker.appendChild(text)
        if (range) range.insertNode(marker)
        else element.append(marker)
        const caret = document.createRange()
        caret.setStart(text, 1)
        caret.collapse(true)
        selection?.removeAllRanges()
        selection?.addRange(caret)
        rememberSelection()
        element.dispatchEvent(new Event('input', { bubbles: true }))
        return
      }

      const segments: { node: Text; start: number; end: number }[] = []
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text
        if (!range.intersectsNode(text)) continue
        const start = text === range.startContainer ? range.startOffset : 0
        const end = text === range.endContainer ? range.endOffset : text.data.length
        if (start < end) segments.push({ node: text, start, end })
      }
      let first: HTMLElement | null = null
      let last: HTMLElement | null = null
      for (const segment of segments) {
        let node = segment.node
        if (segment.end < node.data.length) node.splitText(segment.end)
        if (segment.start > 0) node = node.splitText(segment.start) as Text
        const wrapper = document.createElement('span')
        wrapper.dataset.ff = family.id
        wrapper.style.fontFamily = family.stack
        node.parentNode?.insertBefore(wrapper, node)
        wrapper.append(node)
        if (!first) first = wrapper
        last = wrapper
      }
      if (first && last) {
        const keep = document.createRange()
        keep.setStartBefore(first)
        keep.setEndAfter(last)
        selection?.removeAllRanges()
        selection?.addRange(keep)
        rememberSelection()
      }
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  /** Wraps the selection in a tag the Markdown renderer understands. */
  const surround = (tag: string) => {
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      element.focus()
      const selected = window.getSelection()?.toString() ?? ''
      document.execCommand(
        'insertHTML',
        false,
        `<${tag}>${esc(selected || 'metin')}</${tag}>`,
      )
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  const insertHtml = (markup: string) => {
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      // The file picker and the menus blur the note, so the caret has to come
      // back before inserting. With no remembered caret (the note was never
      // focused), append at the end instead of dropping the content.
      const restored = restoreSelection()
      element.focus()
      if (restored) document.execCommand('insertHTML', false, markup)
      else element.insertAdjacentHTML('beforeend', markup)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  const linkNow = () => {
    const href = window.prompt('Bağlantı adresi', 'https://')
    if (!href) return
    const selected = window.getSelection()?.toString() || href
    insertHtml(`<a href="${esc(href)}">${esc(selected)}</a>`)
  }

  /** Inserts a [[note link]]; clicking it later jumps to that note. */
  const wikiNow = () => setLinkOpen(true)

  /** Moves to the next match; the browser highlights it in place. */
  const goToMatch = (position: number, query = findQuery) => {
    if (!query.trim()) return
    if (query === findQuery) {
      if (!matches.length) return
      const next = ((position % matches.length) + matches.length) % matches.length
      setFindAt(next)
    } else {
      setFindAt(0)
    }
    focusBody()
    window.requestAnimationFrame(() => {
      const find = (
        window as unknown as {
          find?: (text: string, cs?: boolean, back?: boolean, wrap?: boolean) => boolean
        }
      ).find
      find?.(query, false, false, true)
    })
  }

  /** A near-spelling chip replaces the query so Enter keeps navigating it. */
  const jumpToWord = (word: string) => {
    setFindQuery(word)
    setFindAt(0)
    goToMatch(0, word)
  }

  const replaceCurrent = () => {
    if (!matches.length) {
      onToast('Eşleşme yok')
      return
    }
    const start = matches[Math.min(findAt, matches.length - 1)]!
    commitBody(
      note.body.slice(0, start) +
        findReplace +
        note.body.slice(start + findQuery.length),
      true,
    )
    setFindAt(0)
    setRevision((value) => value + 1)
  }

  const replaceAll = () => {
    if (!findQuery) return
    const pattern = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    commitBody(note.body.replace(new RegExp(pattern, 'gi'), findReplace), true)
    setFindAt(0)
    setRevision((value) => value + 1)
    onToast(`${matches.length} eşleşme değiştirildi`)
  }

  /** Strips bold/italic/strike/color from the selection, keeping the words. */
  const clearFormatting = () => {
    setView('note')
    window.requestAnimationFrame(() => {
      const element = bodyRef.current
      if (!element) return
      ensureSelection()
      element.focus()
      document.execCommand('removeFormat')
      clearSelectionColor(true, true)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  type EditorTool = {
    label: string
    hint: string
    icon: ToolIconName
    tab: FormatTab
    run: () => void
  }
  const toolGroups: EditorTool[][] = [
    [
      {
        label: 'Başlık',
        hint: 'Başlık',
        icon: 'heading',
        tab: 'text',
        run: () => command('formatBlock', 'h2'),
      },
      {
        label: 'Kalın',
        hint: 'Kalın (Ctrl/⌘+B)',
        icon: 'bold',
        tab: 'text',
        run: () => command('bold'),
      },
      {
        label: 'İtalik',
        hint: 'İtalik (Ctrl/⌘+I)',
        icon: 'italic',
        tab: 'text',
        run: () => command('italic'),
      },
      {
        label: 'Altı çizili',
        hint: 'Altı çizili (Ctrl/⌘+U)',
        icon: 'underline',
        tab: 'text',
        run: () => command('underline'),
      },
      {
        label: 'Vurgu',
        hint: 'Vurgu',
        icon: 'highlight',
        tab: 'text',
        run: () => surround('mark'),
      },
      {
        label: 'Üstü çizili',
        hint: 'Üstü çizili',
        icon: 'strike',
        tab: 'text',
        run: () => surround('del'),
      },
      {
        label: 'Temizle',
        hint: 'Seçili metnin kalın/italik/renk biçimini temizle',
        icon: 'clear',
        tab: 'text',
        run: clearFormatting,
      },
    ],
    [
      {
        label: 'Madde',
        hint: 'Madde listesi',
        icon: 'bullet',
        tab: 'text',
        run: () => command('insertUnorderedList'),
      },
      {
        label: 'Numaralı',
        hint: 'Numaralı liste',
        icon: 'numbered',
        tab: 'text',
        run: () => command('insertOrderedList'),
      },
      {
        label: 'Görev',
        hint: 'Yapılacaklar',
        icon: 'task',
        tab: 'text',
        run: () =>
          insertHtml('<ul><li><input type="checkbox"> görev</li></ul><p><br></p>'),
      },
      {
        label: 'Alıntı',
        hint: 'Alıntı',
        icon: 'quote',
        tab: 'text',
        run: () => command('formatBlock', 'blockquote'),
      },
      {
        label: 'Kod',
        hint: 'Kod bloğu',
        icon: 'code',
        tab: 'text',
        run: () => command('formatBlock', 'pre'),
      },
      {
        label: 'Tablo',
        hint: 'Tablo ekle',
        icon: 'table',
        tab: 'text',
        run: () =>
          insertHtml(
            '<table><thead><tr><th>Başlık</th><th>Başlık</th></tr></thead><tbody><tr><td>Hücre</td><td>Hücre</td></tr></tbody></table><p><br></p>',
          ),
      },
    ],
    [
      {
        label: 'Bağlantı',
        hint: 'Bağlantı',
        icon: 'link',
        tab: 'insert',
        run: linkNow,
      },
      {
        label: 'Not bağlantısı',
        hint: 'Başka bir nota bağlan: [[not adı]]',
        icon: 'note',
        tab: 'insert',
        run: wikiNow,
      },
      {
        label: 'Bul',
        hint: 'Bul ve değiştir (Ctrl/⌘+F)',
        icon: 'find',
        tab: 'edit',
        run: openFind,
      },
    ],
  ]
  const tools = toolGroups.flat()

  const addTag = () => {
    const tag = tagDraft.trim().replace(/^#+/, '').slice(0, 40)
    setTagDraft('')
    if (!tag || note.tags.includes(tag)) return
    onChange({ tags: [...note.tags, tag].slice(0, 24) })
  }

  async function handleUpload(files: FileList | null, kind: 'image' | 'pdf') {
    const file = files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const attachment: Attachment = await upload(file)
      if (kind === 'image') {
        insertHtml(
          `<p><img src="/api/files/${attachment.id}" alt="${esc(attachment.name)}"></p>`,
        )
        onToast('Fotoğraf nota eklendi')
      } else {
        insertHtml(
          `<p><a href="/api/files/${attachment.id}">📄 ${esc(attachment.name)}</a></p>`,
        )
        onToast('PDF nota eklendi')
      }
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : 'Dosya yüklenemedi')
    } finally {
      setUploading(false)
      if (imageInput.current) imageInput.current.value = ''
      if (pdfInput.current) pdfInput.current.value = ''
    }
  }

  const exportText = () => noteToText(note, attachments)

  const inkActions = (
    <div className="ink-tools">
      <div className="segmented">
        {(
          [
            ['pen', 'Kalem'],
            ['marker', 'Fosforlu'],
            ['eraser', 'Silgi'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={inkTool === value ? 'on' : ''}
            onClick={() => setInkTool(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="ink-colors" role="group" aria-label="Kalem rengi">
        {INK_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={inkColor === color ? 'dot dot--on' : 'dot'}
            style={{ background: color }}
            aria-label={color}
            onClick={() => {
              setInkColor(color)
              if (inkTool === 'eraser') setInkTool('pen')
            }}
          />
        ))}
      </div>
      <div className="segmented">
        {INK_WIDTHS.map((item) => (
          <button
            key={item.value}
            type="button"
            className={inkWidth === item.value ? 'on' : ''}
            onClick={() => setInkWidth(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="ink-actions">
        <button
          type="button"
          className="ghost"
          disabled={!note.ink.length}
          onClick={() => {
            const last = note.ink[note.ink.length - 1]
            if (!last) return
            setRedo((stack) => [...stack, last])
            onChange({ ink: note.ink.slice(0, -1) })
          }}
        >
          Geri al
        </button>
        <button
          type="button"
          className="ghost"
          disabled={!redo.length}
          onClick={() => {
            const next = redo[redo.length - 1]
            if (!next) return
            setRedo(redo.slice(0, -1))
            onChange({ ink: [...note.ink, next] })
          }}
        >
          Yinele
        </button>
        <button
          type="button"
          className="ghost ghost--danger"
          disabled={!note.ink.length}
          onClick={() => {
            setRedo([])
            onChange({ ink: [] })
          }}
        >
          Temizle
        </button>
        <label className="toggle">
          <input
            type="checkbox"
            checked={penOnly}
            onChange={(event) => onPenOnlyChange(event.target.checked)}
          />
          Sadece kalem
        </label>
      </div>
    </div>
  )

  const zoomControls = (extraClass = '') => (
    <div
      className={extraClass ? `editor__zoom ${extraClass}` : 'editor__zoom'}
      role="group"
      aria-label="Sayfa yakınlaştırma"
    >
      <button
        type="button"
        className="icon-btn"
        disabled={zoom <= ZOOM_MIN}
        onClick={() => changeZoom(zoom - ZOOM_STEP)}
        title="Uzaklaştır (en az %50)"
        aria-label="Uzaklaştır"
      >
        −
      </button>
      <button
        type="button"
        className="editor__zoom-value"
        onClick={() => changeZoom(1)}
        title="Yakınlaştırmayı sıfırla"
        aria-live="polite"
        aria-label={`Sayfa ölçeği %${Math.round(zoom * 100)}; sıfırla`}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        className="icon-btn"
        disabled={zoom >= ZOOM_MAX}
        onClick={() => changeZoom(zoom + ZOOM_STEP)}
        title="Yakınlaştır (en fazla %150)"
        aria-label="Yakınlaştır"
      >
        ＋
      </button>
    </div>
  )

  return (
    <div
      className={[
        'editor',
        modern ? 'editor--modern' : '',
        zen ? 'editor--zen' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-format-open={formatOpen ? 'true' : undefined}
    >
      <div className="editor__bar">
        {onShowList && (
          <button
            type="button"
            className="icon-btn editor__show-list"
            onClick={onShowList}
            title="Not listesini göster"
            aria-label="Not listesini göster"
          >
            <ToolIcon name="sidebar" />
          </button>
        )}
        {modern && onOpenLibrary && (
          <button
            type="button"
            className="icon-btn editor__library"
            onClick={onOpenLibrary}
            aria-label="Kitaplık"
            title="Kitaplık"
          >
            <ToolIcon name="sidebar" />
          </button>
        )}
        <button
          type="button"
          className="icon-btn editor__back"
          onClick={onBack}
          aria-label="Notlara dön"
          title="Notlara dön"
        >
          ←
        </button>

        <label className="editor__notebook">
          <span className="editor__notebook-label">Defter</span>
          <input
            className="folder-input"
            list="murekkep-folders"
            value={note.folder}
            placeholder="Defter seç"
            maxLength={60}
            disabled={locked}
            onChange={(event) => onChange({ folder: event.target.value })}
          />
        </label>

        {modern && (
          <button
            type="button"
            className={barMenuOpen ? 'm-bar__menu-toggle is-on' : 'm-bar__menu-toggle'}
            aria-expanded={barMenuOpen}
            aria-controls="m-bar-secondary"
            aria-label="Sayfa ve dışa aktarma araçları"
            title="Sayfa ve dışa aktarma"
            onClick={() => setBarMenuOpen((value) => !value)}
          >
            <ToolIcon name="more" />
          </button>
        )}

        <div
          className={
            modern
              ? 'editor__actions editor__strip m-bar'
              : 'editor__actions editor__strip'
          }
        >
          <div className="editor__primary">
          <span className="m-deck__label" aria-hidden="true">
            {modern && view === 'ink' ? 'Çizim' : 'Metin'}
          </span>
          {modern && view === 'note' && (
            <button
              type="button"
              className={formatOpen ? 'icon-btn m-format-btn is-on' : 'icon-btn m-format-btn'}
              title="Biçimlendirme paneli"
              aria-label="Biçimlendirme paneli"
              aria-expanded={formatOpen}
              onPointerDown={(event) => {
                event.preventDefault()
                rememberSelection()
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setFormatTab('text')
                setFormatOpen(true)
              }}
            >
              Aa
            </button>
          )}
          {modern && view === 'ink' && <div className="m-bar__ink">{inkActions}</div>}
          {(!modern || view === 'note') && (
          <>
          <button
            type="button"
            className="icon-btn"
            title="Notta ara (Ctrl/⌘+F)"
            aria-label="Notta ara"
            onClick={openFind}
          >
            <ToolIcon name="find" />
          </button>

          <button
            type="button"
            className={note.pinned ? 'icon-btn icon-btn--on' : 'icon-btn'}
            title={note.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}
            aria-label={note.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}
            aria-pressed={note.pinned}
            onClick={() => onChange({ pinned: !note.pinned })}
          >
            {note.pinned ? '★' : '☆'}
          </button>

          <button
            type="button"
            className="icon-btn icon-btn--text"
            title="PDF olarak dışa aktar"
            aria-label="PDF olarak dışa aktar"
            disabled={pdfBusy}
            onClick={() => void exportPdf()}
          >
            {pdfBusy ? 'PDF…' : 'PDF'}
          </button>

          <button
            type="button"
            className={
              zen ? 'icon-btn icon-btn--on editor__zen' : 'icon-btn editor__zen'
            }
            title={
              zen
                ? 'Odaktan çık (Ctrl/⌘+Shift+E)'
                : 'Odak modu — yan panelleri gizle (Ctrl/⌘+Shift+E)'
            }
            aria-label={zen ? 'Odaktan çık' : 'Odak modu'}
            aria-pressed={zen}
            onClick={() => toggleZen(!zen)}
          >
            <ToolIcon name="focus" />
          </button>

          {zoomControls('editor__zoom--full')}

          {modern && (
            <div className="editor__zoom editor__zoom--compact">
              <button
                type="button"
                className={zoomOpen ? 'icon-btn editor__zoom-chip is-on' : 'icon-btn editor__zoom-chip'}
                aria-expanded={zoomOpen}
                aria-label={`Yakınlaştırma, sayfa ölçeği %${Math.round(zoom * 100)}`}
                title="Yakınlaştırma"
                onClick={() => setZoomOpen((value) => !value)}
              >
                {Math.round(zoom * 100)}%
              </button>
              {zoomOpen && (
                <div className="editor__zoom-pop" role="group" aria-label="Sayfa yakınlaştırma">
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={zoom <= ZOOM_MIN}
                    onClick={() => changeZoom(zoom - ZOOM_STEP)}
                    aria-label="Uzaklaştır"
                    title="Uzaklaştır (en az %50)"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="editor__zoom-value"
                    onClick={() => changeZoom(1)}
                    aria-label={`Sayfa ölçeği %${Math.round(zoom * 100)}; sıfırla`}
                    title="Yakınlaştırmayı sıfırla"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={zoom >= ZOOM_MAX}
                    onClick={() => changeZoom(zoom + ZOOM_STEP)}
                    aria-label="Yakınlaştır"
                    title="Yakınlaştır (en fazla %150)"
                  >
                    ＋
                  </button>
                </div>
              )}
            </div>
          )}

            </>
          )}

          </div>

          <div
            id={modern ? 'm-bar-secondary' : undefined}
            className="editor__secondary"
            data-open={modern ? barMenuOpen : undefined}
          >
          <span className="m-deck__label" aria-hidden="true">
            {modern ? 'Sayfa' : 'Dışa aktar'}
          </span>
          {modern && (
          <Popover
            className="editor__color"
            label={
              <>
                <span className="editor__color-dot" aria-hidden="true" />
                <span className="editor__action-text">Sayfa</span>
              </>
            }
            title="Not rengi"
            ariaLabel="Not rengi"
          >
            {(close) => (
              <div className="swatches">
                {COLORS.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    className={`swatch swatch--${color.id} ${note.color === color.id ? 'swatch--on' : ''}`}
                    title={color.label}
                    aria-label={color.label}
                    onClick={() => {
                      onChange({ color: color.id })
                      close()
                    }}
                  />
                ))}
              </div>
            )}
          </Popover>
          )}

          {modern && (
            <button
              type="button"
              className="icon-btn icon-btn--text m-bar__style"
              title="Sayfa stili"
              aria-label="Sayfa stili"
              disabled={locked}
              onClick={() => {
                setBarMenuOpen(false)
                setPanel('style')
              }}
            >
              Stil
            </button>
          )}

          <Popover
            wide
            label={
              <>
                <svg
                  className="editor__action-glyph"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" />
                </svg>
                <span className="editor__action-text">Dışa aktar</span>
              </>
            }
            title="Dışa aktar ve paylaş"
            ariaLabel="Dışa aktar ve paylaş"
          >
            {(close) => (
              <div className="menu">
                <button
                  type="button"
                  onClick={() => {
                    close()
                    void exportPdf()
                  }}
                >
                  PDF olarak dışa aktar
                  <small>PDF dosyası olarak indirilir</small>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    startPrint()
                  }}
                >
                  Yazdır
                  <small>{desktop ? 'Windows yazdırma penceresi' : 'Tarayıcı yazdırma penceresi'}</small>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    downloadText(safeFilename(note, 'txt'), exportText())
                    onToast('TXT dosyası indirildi')
                  }}
                >
                  TXT olarak indir
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    void copyText(exportText()).then((ok) =>
                      onToast(
                        ok ? 'Not panoya kopyalandı' : 'Panoya kopyalanamadı',
                      ),
                    )
                  }}
                >
                  Metni kopyala
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    downloadText(safeFilename(note, 'md'), noteToMarkdown(note))
                    onToast('Markdown dosyası indirildi')
                  }}
                >
                  Markdown (.md) indir
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    void shareNote(note, exportText()).then((result) =>
                      onToast(
                        result === 'shared'
                          ? 'Paylaşım penceresi açıldı'
                          : result === 'copied'
                            ? 'Not panoya kopyalandı'
                            : 'Paylaşılamadı',
                      ),
                    )
                  }}
                >
                  Paylaş
                </button>
              </div>
            )}
          </Popover>

          {modern && (
            <button
              type="button"
              className="icon-btn icon-btn--text m-bar__print"
              title="Yazdır"
              aria-label="Yazdır"
              onClick={() => {
                setBarMenuOpen(false)
                startPrint()
              }}
            >
              Yazdır
            </button>
          )}

          <Popover
            label={<ToolIcon name="more" />}
            title="Diğer işlemler"
            ariaLabel="Diğer işlemler"
          >
            {(close) => (
              <div className="menu">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    close()
                    setPanel('style')
                  }}
                >
                  Not stili
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    close()
                    setPanel('history')
                  }}
                >
                  Sürüm geçmişi
                  <small>Önceki hâllere dön</small>
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    close()
                    openAi(false)
                  }}
                >
                  AI ile düzenle
                  <small>Genel düzenleme, tablo, madde listesi</small>
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    close()
                    openAi(true)
                  }}
                >
                  Seçimi AI ile düzenle
                  <small>Yalnızca seçili metni işler</small>
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    close()
                    setSourceMode((value) => {
                      const next = !value
                      try {
                        window.localStorage.setItem(
                          'murekkep.source-mode',
                          next ? '1' : '0',
                        )
                      } catch {
                        // The mode still works for this session.
                      }
                      return next
                    })
                    setView('note')
                  }}
                >
                  {sourceMode ? 'Markdown kaynağı · açık' : 'Markdown kaynağı'}
                  <small># ve ** işaretleriyle yaz</small>
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    close()
                    const element = bodyRef.current
                    const saved = savedSelection.current
                    let markdown = ''
                    if (element && saved) {
                      const range = rangeFromOffsets(element, saved)
                      if (range) markdown = selectionMarkdown(element, range)
                    }
                    const selected =
                      markdown.trim() ||
                      selectedText.current.trim() ||
                      window.getSelection()?.toString().trim() ||
                      ''
                    if (!selected) {
                      onToast('Önce notta bir metin seç.')
                      return
                    }
                    selectedText.current = ''
                    savedSelection.current = null
                    onSaveBlock(selected)
                  }}
                >
                  Bloğu kaydet
                  <small>Seçili metni yeniden kullan</small>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    toggleZen(!zen)
                  }}
                >
                  {zen ? 'Odaktan çık' : 'Odak modu'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    startPrint()
                  }}
                >
                  Yazdır
                </button>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    setShareOpen(true)
                  }}
                >
                  Paylaşım bağlantıları
                  <small>Süreli, salt okunur; tek tek iptal</small>
                </button>
                {remindersAvailable() && (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      close()
                      setReminderOpen(true)
                    }}
                  >
                    Hatırlatıcı
                    <small>
                      {reminderFor(note.id)
                        ? reminderLabel(reminderFor(note.id)!.at)
                        : 'Saat kur, hatırlatılsın'}
                    </small>
                  </button>
                )}
                <hr className="menu__sep" />
                {locked ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ deleted: false })
                        close()
                      }}
                    >
                      Çöpten geri yükle
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        close()
                        onPurge()
                      }}
                    >
                      Kalıcı olarak sil
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ archived: !note.archived })
                        close()
                      }}
                    >
                      {note.archived ? 'Arşivden çıkar' : 'Arşivle'}
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        onChange({ deleted: true, pinned: false })
                        close()
                      }}
                    >
                      Çöpe taşı
                    </button>
                  </>
                )}
              </div>
            )}
          </Popover>
          </div>
        </div>
      </div>

      <div
        ref={zoomScrollRef}
        className={[
          'editor__scroll',
          zoom > 1 ? 'editor__scroll--zoomed' : '',
          zoom < 1 ? 'editor__scroll--zoomed-out' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
                  <div
            className={`${styled ? 'sheet sheet--styled' : 'sheet'}${
              modern ? ' m-sheet' : ''
            }`}
            data-template={note.template}
            data-page={note.pageColor}
            data-contrast={
              autoContrast && note.pageColor !== 'default' ? 'on' : undefined
            }
            style={{ zoom, width: `${zoom * 100}%` }}
          >
          <textarea
            ref={titleRef}
            className="title-input"
            rows={1}
            value={note.title}
            placeholder="Başlıksız not"
            maxLength={300}
            disabled={locked}
            aria-label="Not başlığı"
            onChange={(event) =>
              onChange({
                title: event.target.value.replace(/\s*\n+\s*/g, ' '),
              })
            }
            onKeyDown={(event) => {
              // A title is one line of meaning even when it wraps on a phone.
              if (event.key === 'Enter') {
                event.preventDefault()
                bodyRef.current?.focus()
              }
            }}
          />

          <div className="meta-line">
            <span>
              {new Date(note.updatedAt).toLocaleString('tr-TR', {
                day: 'numeric',
                month: 'long',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>{note.updatedAt === note.createdAt ? 'oluşturuldu' : 'güncellendi'}</span>
            {note.ink.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{note.ink.length} çizim</span>
              </>
            )}
            {note.archived && <span className="pill">Arşiv</span>}
            {locked && <span className="pill pill--danger">Çöpte</span>}
          </div>

          <div className="note-subhead">
            <div className="tag-row">
            {note.tags.map((tag) => (
              <span className="tag-chip" key={tag}>
                #{tag}
                <button
                  type="button"
                  aria-label={`${tag} etiketini kaldır`}
                  onClick={() =>
                    onChange({
                      tags: note.tags.filter((item) => item !== tag),
                    })
                  }
                >
                  ×
                </button>
              </span>
            ))}
            {!locked && (
              <input
                className="tag-input"
                value={tagDraft}
                placeholder="+ etiket"
                maxLength={40}
                onChange={(event) => setTagDraft(event.target.value)}
                onBlur={addTag}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ',') {
                    event.preventDefault()
                    addTag()
                  }
                }}
              />
            )}
            </div>

            <div className="note-view" role="group" aria-label="Görünüm">
              {VIEWS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={view === item.id ? 'on' : ''}
                  onClick={() => setView(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="sheet__body">
            {view === 'note' && (
              <div
                className={sourceMode ? 'typing typing--source' : 'typing'}
                onKeyDown={(event) => {
                  if (!(event.metaKey || event.ctrlKey)) return
                  const key = event.key.toLowerCase()
                  // Text fields inside the toolbar keep their own undo history.
                  if (
                    (key === 'z' || key === 'y') &&
                    (event.target as HTMLElement | null)?.closest(
                      'input, textarea',
                    )
                  )
                    return
                  if (key === 'z') {
                    event.preventDefault()
                    event.stopPropagation()
                    if (event.shiftKey) redoBody()
                    else undoBody()
                  } else if (key === 'y') {
                    event.preventDefault()
                    event.stopPropagation()
                    redoBody()
                  } else if (
                    (key === 'f' || key === 'h') &&
                    // Shift+F is the all-notes search; let it reach the app.
                    !(key === 'f' && event.shiftKey)
                  ) {
                    event.preventDefault()
                    event.stopPropagation()
                    openFind()
                  }
                }}
              >
                {!modern && (
                <>
                <div className="note-tools" role="toolbar" aria-label="Yazı biçimi">
                  <div className="note-tools__group">
                  <label className="note-tools__field">
                    <span className="sr-only">Yazı tipi</span>
                    <select
                      value={fontChoice}
                      disabled={locked}
                      onPointerDown={() => rememberSelection()}
                      onChange={(event) => {
                        setFontChoice(event.target.value)
                        applyFontFamily(event.target.value)
                      }}
                    >
                      {FONT_FAMILIES.map((family) => (
                        <option key={family.id} value={family.id}>
                          {family.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="note-tools__field note-tools__field--size">
                    <span className="sr-only">Yazı boyutu</span>
                    <select
                      value={String(textSize)}
                      disabled={locked}
                      onPointerDown={() => rememberSelection()}
                      onChange={(event) => {
                        const next = Number(event.target.value)
                        setTextSize(next)
                        applyTextSize(next)
                      }}
                    >
                      {TEXT_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </label>
                  </div>
                  <div className="note-tools__group">
                  <button
                    type="button"
                    className={colorOpen ? 'note-tools__btn is-on' : 'note-tools__btn'}
                    title="Yazı rengi"
                    aria-label="Yazı rengi"
                    aria-expanded={colorOpen}
                    disabled={locked}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      rememberSelection()
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setColorOpen((value) => !value)}
                  >
                    <span className="note-tools__swatch" aria-hidden="true" />
                    Renk
                  </button>
                  <button
                    type="button"
                    className={formatOpen ? 'note-tools__btn is-on' : 'note-tools__btn'}
                    title="Biçimlendirme araçları"
                    aria-label="Biçimlendirme araçları"
                    aria-expanded={formatOpen}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      rememberSelection()
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setFormatTab('text')
                      setFormatOpen(true)
                    }}
                  >
                    <ToolIcon name="more" />
                    Biçim
                  </button>
                  <button
                    type="button"
                    className={
                      pageColorOpen ? 'note-tools__btn is-on' : 'note-tools__btn'
                    }
                    title="Sayfa rengi"
                    aria-label="Sayfa rengi"
                    aria-expanded={pageColorOpen}
                    disabled={locked}
                    onClick={() => setPageColorOpen((value) => !value)}
                  >
                    <span
                      className="note-tools__swatch note-tools__swatch--page"
                      aria-hidden="true"
                    />
                    Sayfa
                  </button>
                  </div>
                </div>

                {pageColorOpen && (
                  <div
                    className="colorbar colorbar--page"
                    role="group"
                    aria-label="Sayfa rengi"
                  >
                    <span className="colorbar__label">Sayfa rengi</span>
                    {PAGE_TINTS.map((tint) => (
                      <button
                        key={tint.id}
                        type="button"
                        className={
                          note.pageColor === tint.id ? 'dot dot--on' : 'dot'
                        }
                        data-tint={tint.id}
                        title={tint.label}
                        aria-label={tint.label}
                        aria-pressed={note.pageColor === tint.id}
                        disabled={locked}
                        onClick={() => onChange({ pageColor: tint.id })}
                      />
                    ))}
                    <button
                      type="button"
                      className="colorbar__close"
                      onClick={() => setPageColorOpen(false)}
                    >
                      Kapat
                    </button>
                  </div>
                )}
                </>
                )}

                {formatOpen &&
                  createPortal(
                    <div
                      className="format-drawer"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="format-drawer-title"
                      onClick={(event) => {
                        if (event.target === event.currentTarget) setFormatOpen(false)
                      }}
                    >
                      <div
                        className="format-drawer__panel"
                        data-format-tab={formatTab}
                      >
                        <header className="format-drawer__head">
                          <div>
                            <span>Mürekkep · biçim</span>
                            <strong id="format-drawer-title">Biçimlendirme</strong>
                          </div>
                          <button
                            type="button"
                            className="format-drawer__close"
                            aria-label="Biçimlendirme menüsünü kapat"
                            onClick={() => setFormatOpen(false)}
                          >
                            ×
                          </button>
                        </header>
                        <div
                          className="format-drawer__tabs"
                          role="group"
                          aria-label="Biçim bölümleri"
                        >
                          {FORMAT_TABS.map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              className={formatTab === tab.id ? 'on' : ''}
                              aria-pressed={formatTab === tab.id}
                              onClick={() => setFormatTab(tab.id)}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                        <div className="format-drawer__text" data-format-tab="text">
                          <label className="format-drawer__field">
                            <span>Yazı tipi</span>
                            <select
                              value={fontChoice}
                              disabled={locked}
                              onPointerDown={() => rememberSelection()}
                              onChange={(event) => {
                                setFontChoice(event.target.value)
                                applyFontFamily(event.target.value)
                              }}
                            >
                              {FONT_FAMILIES.map((family) => (
                                <option key={family.id} value={family.id}>
                                  {family.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="format-drawer__field format-drawer__field--size">
                            <span>Punto</span>
                            <select
                              value={String(textSize)}
                              disabled={locked}
                              onPointerDown={() => rememberSelection()}
                              onChange={(event) => {
                                const next = Number(event.target.value)
                                setTextSize(next)
                                applyTextSize(next)
                              }}
                            >
                              {TEXT_SIZES.map((size) => (
                                <option key={size} value={size}>
                                  {size}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            className="format-drawer__color"
                            disabled={locked}
                            onClick={() => {
                              setFormatOpen(false)
                              setColorOpen(true)
                            }}
                          >
                            <span className="note-tools__swatch" aria-hidden="true" />
                            Yazı rengi
                          </button>
                        </div>
                        <div className="format-drawer__grid">
                          {tools.map((tool) => (
                            <button
                              key={tool.label}
                              type="button"
                              data-format-tab={tool.tab}
                              disabled={locked}
                              title={tool.hint}
                              onPointerDown={(event) => {
                                event.preventDefault()
                                rememberSelection()
                              }}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                tool.run()
                                setFormatOpen(false)
                              }}
                            >
                              <ToolIcon name={tool.icon} />
                              <span>{tool.label}</span>
                            </button>
                          ))}
                          {/*
                            The file input itself sits on top of the tile. A tap
                            therefore reaches it natively: Android's WebView only
                            opens the system picker for a real activation, and a
                            scripted click() behind a cancelled pointerdown never
                            produced one, so the button did nothing at all.
                          */}
                          <label
                            className="format-drawer__pick"
                            data-format-tab="insert"
                            title={uploading ? 'Yükleniyor…' : 'Fotoğraf ekle'}
                            onPointerDown={() => rememberSelection()}
                          >
                            <ToolIcon name="image" />
                            <span>Fotoğraf</span>
                            <input
                              ref={imageInput}
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                              aria-label="Fotoğraf ekle"
                              disabled={locked || uploading}
                              onChange={(event) => {
                                const files = event.target.files
                                setFormatOpen(false)
                                void handleUpload(files, 'image')
                              }}
                            />
                          </label>
                          <label
                            className="format-drawer__pick"
                            data-format-tab="insert"
                            title="PDF ekle"
                            onPointerDown={() => rememberSelection()}
                          >
                            <ToolIcon name="pdf" />
                            <span>PDF ekle</span>
                            <input
                              ref={pdfInput}
                              type="file"
                              accept="application/pdf"
                              aria-label="PDF ekle"
                              disabled={locked || uploading}
                              onChange={(event) => {
                                const files = event.target.files
                                setFormatOpen(false)
                                void handleUpload(files, 'pdf')
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            data-format-tab="insert"
                            disabled={locked}
                            title="Sesle yaz"
                            onClick={() => {
                              setFormatOpen(false)
                              setVoiceOpen(true)
                            }}
                          >
                            <ToolIcon name="voice" />
                            <span>Sesle yaz</span>
                          </button>
                          <button
                            type="button"
                            data-format-tab="edit"
                            disabled={locked || !canUndo}
                            title="Geri al (Ctrl/⌘+Z)"
                            onClick={undoBody}
                          >
                            <ToolIcon name="undo" />
                            <span>Geri al</span>
                          </button>
                          <button
                            type="button"
                            data-format-tab="edit"
                            disabled={locked || !canRedo}
                            title="İleri al (Ctrl/⌘+Shift+Z)"
                            onClick={redoBody}
                          >
                            <ToolIcon name="redo" />
                            <span>İleri al</span>
                          </button>
                          {(
                            [
                              ['pen', 'Kalem', 'Kalemle çiz'],
                              ['marker', 'Fosforlu', 'Fosforlu kalem'],
                              ['eraser', 'Silgi', 'Silgi'],
                            ] as const
                          ).map(([tool, label, hint]) => (
                              <button
                                key={tool}
                                type="button"
                                data-format-tab="draw"
                                title={hint}
                                onClick={() => {
                                  setView('ink')
                                  setInkTool(tool)
                                  setFormatOpen(false)
                                }}
                              >
                                <ToolIcon name={tool} />
                                <span>{label}</span>
                              </button>
                            ))}
                        </div>

                        <div className="format-drawer__spacing" data-format-tab="text">
                          <span>Satır aralığı</span>
                          <div
                            className="segmented"
                            role="group"
                            aria-label="Satır aralığı"
                          >
                            {LINE_SPACINGS.map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                className={lineSpacing === option.id ? 'on' : ''}
                                title={option.hint}
                                aria-pressed={lineSpacing === option.id}
                                onClick={() => onLineSpacing(option.id)}
                              >
                                {option.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {!modern && (
                          <>
                            <div
                              className="format-drawer__tint"
                              data-format-tab="text"
                            >
                              <span>Sayfa rengi</span>
                              <div
                                className="tint-row"
                                role="group"
                                aria-label="Sayfa rengi"
                              >
                                {PAGE_TINTS.map((tint) => (
                                  <button
                                    key={tint.id}
                                    type="button"
                                    className={
                                      note.pageColor === tint.id
                                        ? 'tint tint--on'
                                        : 'tint'
                                    }
                                    data-tint={tint.id}
                                    title={tint.label}
                                    aria-label={tint.label}
                                    aria-pressed={note.pageColor === tint.id}
                                    disabled={locked}
                                    onClick={() =>
                                      onChange({ pageColor: tint.id })
                                    }
                                  />
                                ))}
                              </div>
                            </div>

                            <div
                              className="format-drawer__tint"
                              data-format-tab="text"
                            >
                              <span>Not rengi</span>
                              <div
                                className="swatches"
                                role="group"
                                aria-label="Not rengi"
                              >
                                {COLORS.map((color) => (
                                  <button
                                    key={color.id}
                                    type="button"
                                    className={`swatch swatch--${color.id} ${
                                      note.color === color.id
                                        ? 'swatch--on'
                                        : ''
                                    }`}
                                    title={color.label}
                                    aria-label={color.label}
                                    aria-pressed={note.color === color.id}
                                    disabled={locked}
                                    onClick={() => onChange({ color: color.id })}
                                  />
                                ))}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </div>,
                    document.body,
                  )}

                {colorOpen && (
                  <div className="colorbar" role="group" aria-label="Yazı rengi">
                    <span className="colorbar__label">Yazı rengi</span>
                    {TEXT_COLORS.map((color) => (
                      <button
                        key={color.value}
                        type="button"
                        className="dot"
                        style={{ background: color.value }}
                        title={color.label}
                        aria-label={color.label}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          pickingColor.current = false
                          applyTextColor(color.value)
                        }}
                      />
                    ))}
                    <button
                      type="button"
                      className="colorbar__default"
                      title="Seçili metni varsayılan renge döndür"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        pickingColor.current = false
                        applyTextColor(null)
                      }}
                    >
                      Varsayılan
                    </button>
                    <label className="colorbar__custom" title="Özel renk seç">
                      <input
                        type="color"
                        defaultValue="#c0392b"
                        aria-label="Özel metin rengi"
                        onMouseDown={() => {
                          pickingColor.current = true
                          rememberSelection()
                        }}
                        onChange={(event) => applyTextColor(event.target.value)}
                      />
                      Özel renk
                    </label>
                    <button
                      type="button"
                      className="colorbar__close"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setColorOpen(false)}
                    >
                      Kapat
                    </button>
                  </div>
                )}

                {findOpen && (
                  <div className="findbar" role="search">
                    <input
                      ref={findRef}
                      value={findQuery}
                      placeholder="Notta bul…"
                      aria-label="Notta bul"
                      onChange={(event) => {
                        setFindQuery(event.target.value)
                        setFindAt(0)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          goToMatch(findAt + (event.shiftKey ? -1 : 1))
                        }
                        if (event.key === 'Escape') setFindOpen(false)
                      }}
                    />
                    <input
                      value={findReplace}
                      placeholder="Şununla değiştir…"
                      aria-label="Şununla değiştir"
                      onChange={(event) => setFindReplace(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          replaceCurrent()
                        }
                        if (event.key === 'Escape') setFindOpen(false)
                      }}
                    />
                    <span className="findbar__count">
                      {matches.length ? `${findAt + 1}/${matches.length}` : '0/0'}
                    </span>
                    <button
                      type="button"
                      disabled={!matches.length}
                      title="Önceki (Shift+Enter)"
                      onClick={() => goToMatch(findAt - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={!matches.length}
                      title="Sonraki (Enter)"
                      onClick={() => goToMatch(findAt + 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="findbar__go"
                      disabled={!matches.length}
                      onClick={replaceCurrent}
                    >
                      Değiştir
                    </button>
                    <button
                      type="button"
                      disabled={!matches.length}
                      onClick={replaceAll}
                    >
                      Tümü
                    </button>
                    <button type="button" onClick={() => setFindOpen(false)}>
                      Kapat
                    </button>

                    {findQuery.trim().length >= searchLetters &&
                      (similar.length > 0 || matches.length === 0) && (
                        <div className="findbar__similar-row">
                          {similar.length > 0 ? (
                            <>
                              <span>
                                {matches.length
                                  ? 'Benzer kelimeler:'
                                  : 'Tam eşleşme yok; benzer kelimeler:'}
                              </span>
                              {similar.map((item) => (
                                <button
                                  key={item.word}
                                  type="button"
                                  className="findbar__similar"
                                  title={`“${item.word}” kelimesine git`}
                                  onClick={() => jumpToWord(item.word)}
                                >
                                  {item.word} <em>{item.count}</em>
                                </button>
                              ))}
                            </>
                          ) : (
                            <span className="findbar__none">
                              Eşleşen kelime yok.
                            </span>
                          )}
                        </div>
                      )}

                    <div className="findbar__letters">
                      <span>Benzer kelime eşiği</span>
                      <div
                        className="segmented"
                        role="group"
                        aria-label="Benzer kelime eşiği"
                      >
                        {([2, 3, 4] as SearchLetters[]).map((letters) => (
                          <button
                            key={letters}
                            type="button"
                            className={searchLetters === letters ? 'on' : ''}
                            aria-pressed={searchLetters === letters}
                            title={
                              letters === 2
                                ? 'En az 2 ortak harf: daha çok, daha gevşek eşleşme'
                                : letters === 4
                                  ? 'En az 4 ortak harf: yalnızca çok yakın kelimeler'
                                  : 'En az 3 ortak harf: dengeli eşleşme'
                            }
                            onClick={() => onSearchLetters(letters)}
                          >
                            {letters}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {sourceMode ? (
                  <>
                    <p className="source-hint">
                      Ham Markdown: <code>#</code>, <code>**</code>, <code>-</code>{' '}
                      işaretleriyle yaz. Önizleme için menüden kapat.
                    </p>
                    <textarea
                      ref={sourceRef}
                      className="source-input"
                      value={note.body}
                      readOnly={locked}
                      spellCheck
                      aria-label="Markdown kaynağı"
                      placeholder="# Başlık&#10;&#10;Metin, **kalın**, *italik*, - liste…"
                      onSelect={(event) => {
                        const field = event.currentTarget
                        sourceSelection.current =
                          field.selectionStart === field.selectionEnd
                            ? null
                            : {
                                start: field.selectionStart,
                                end: field.selectionEnd,
                              }
                      }}
                      onChange={(event) => commitBody(event.target.value)}
                    />
                  </>
                ) : (
                  <RichBody
                    value={note.body}
                    readOnly={locked}
                    revision={revision}
                    placeholder="Yazmaya başla… Yazdığın gibi görünür: kalın, başlık, liste, tablo."
                    onChange={(body) => commitBody(body)}
                    elRef={bodyRef}
                    onOpenNote={onOpenLink}
                  />
                )}
              </div>
            )}

            {view === 'ink' && (
              <div className="ink">
                {!modern && inkActions}
                <div className="ink-surface">
                  <InkCanvas
                    strokes={note.ink}
                    tool={inkTool}
                    color={inkColor}
                    width={inkWidth}
                    penOnly={penOnly}
                    onChange={(next) => {
                      setRedo([])
                      onChange({ ink: next })
                    }}
                  />
                </div>
                <p className="ink-hint">
                  Parmakla ya da kalemle çiz. Basınç destekleyen kalemlerde çizgi
                  kalınlığı değişir; yanlış dokunuşlar için “Sadece kalem” modunu aç.
                </p>
              </div>
            )}
          </div>

          {outgoing.length > 0 && (
            <section className="backlinks" aria-label="Bu notun bağlantıları">
              <h3>
                <span aria-hidden="true">→</span> Bu notun bağlantıları
                <em>{outgoing.length}</em>
              </h3>
              <div className="backlinks__list">
                {outgoing.map((link) => (
                  <button
                    key={link.name}
                    type="button"
                    onClick={() => onOpenLink(link.name)}
                  >
                    <span>{link.name}</span>
                    <small>
                      {link.target
                        ? link.target.folder || 'Not'
                        : 'yeni not oluştur'}
                    </small>
                  </button>
                ))}
              </div>
            </section>
          )}

          {backlinks.length > 0 && (
            <section className="backlinks" aria-label="Bu nota bağlananlar">
              <h3>
                <span aria-hidden="true">⇄</span> Bu nota bağlananlar
                <em>{backlinks.length}</em>
              </h3>
              <div className="backlinks__list">
                {backlinks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenNote(item.id)}
                  >
                    <span>{item.title.trim() || 'Başlıksız not'}</span>
                    {item.folder && <small>{item.folder}</small>}
                  </button>
                ))}
              </div>
            </section>
          )}

          <AttachmentStrip
            attachments={attachments}
            onInsertText={(text) =>
              insertHtml(`<p>${esc(text).replace(/\n/g, '<br>')}</p>`)
            }
            onInsert={(attachment) => {
              const src = `/api/files/${attachment.id}`
              insertHtml(
                attachment.mime.startsWith('image/')
                  ? `<p><img src="${src}" alt="${esc(attachment.name)}"></p>`
                  : `<p><a href="${src}">📄 ${esc(attachment.name)}</a></p>`,
              )
            }}
            onDelete={(attachment) => {
              void remove(attachment)
                .then(() => onToast('Ek silindi'))
                .catch((cause) =>
                  onToast(
                    cause instanceof Error ? cause.message : 'Ek silinemedi',
                  ),
                )
            }}
          />

          <div className="editor__foot">
            <span className="editor__save" role="status" aria-live="polite">
              <span
                className={`sync-dot ${
                  status === 'synced'
                    ? 'sync-dot--ok'
                    : status === 'offline' || status === 'error'
                      ? 'sync-dot--bad'
                      : 'sync-dot--busy'
                }`}
                aria-hidden="true"
              />
              {status === 'saving'
                ? 'Kaydediliyor…'
                : status === 'offline'
                  ? 'Çevrimdışısın. Yazdıkların bu cihazda duruyor, bağlantı gelince gönderilecek.'
                  : 'Otomatik kaydedildi'}
            </span>
            <span className="editor__foot-side">
              <span className="editor__meter">
                {words} kelime
                <span aria-hidden="true"> · </span>~{readMinutes} dk
              </span>
              <button
                type="button"
                className="editor__voice"
                onClick={() => setVoiceOpen(true)}
                disabled={locked}
                title="Sesle yaz"
                aria-label="Sesle yaz"
              >
                <ToolIcon name="voice" />
              </button>
            </span>
          </div>
        </div>
      </div>

      {zen && (
        <div className="editor__zen-zoom">{zoomControls()}</div>
      )}

      {zen && (
        <button
          type="button"
          className="zen-exit ghost"
          onClick={() => toggleZen(false)}
        >
          Odaktan çık
        </button>
      )}

      {panel === 'style' && (
        <SheetStyleModal
          template={note.template}
          pageColor={note.pageColor}
          onChange={(patch) => onChange(patch)}
          onClose={() => setPanel(null)}
        />
      )}

      {shareOpen && (
        <ShareLinksModal
          noteId={note.id}
          noteTitle={note.title}
          onToast={onToast}
          onClose={() => setShareOpen(false)}
        />
      )}

      {voiceOpen && (
        <VoiceInputModal
          onInsert={(text) =>
            insertHtml(`<p>${esc(text).replace(/\n/g, '<br>')}</p>`)
          }
          onClose={() => setVoiceOpen(false)}
        />
      )}

      {reminderOpen && (
        <ReminderModal
          note={note}
          onToast={onToast}
          onClose={() => setReminderOpen(false)}
        />
      )}

      {linkOpen && (
        <LinkPicker
          notes={notes}
          onClose={() => setLinkOpen(false)}
          onPick={(title) => {
            setLinkOpen(false)
            insertHtml(
              `<span class="wikilink" role="link" data-note="${esc(title)}">${esc(title)}</span>`,
            )
          }}
        />
      )}

      {panel === 'ai' && (
        <AiEditorModal
          body={aiScope?.text ?? note.body}
          scope={aiScope ? 'selection' : 'note'}
          provider={aiProvider}
          onClose={() => {
            setPanel(null)
            setAiScope(null)
          }}
          onApply={applyAi}
        />
      )}

      {panel === 'history' && (
        <VersionHistoryModal
          noteId={note.id}
          onClose={() => setPanel(null)}
          onRestore={(version) =>
            onChange(
              {
                title: version.title,
                body: version.body,
                tags: version.tags,
                folder: version.folder,
                color: version.color,
                ink: version.ink,
                template: version.template,
                pageColor: version.pageColor,
              },
              // The state being replaced must enter history even inside the
              // one-minute coalescing window.
              { forceVersion: true },
            )
          }
          onToast={onToast}
        />
      )}

      {printInk !== undefined &&
        createPortal(
          <div
            id="print-root"
            role="dialog"
            aria-modal="true"
            aria-label="Yazdırma önizlemesi"
            style={noteSpacingStyle(lineSpacing)}
          >
            <div className="print-toolbar">
              <div className="print-toolbar__title">
                <strong>Yazdırma önizlemesi</strong>
                <small>Pencere açılmazsa PDF indirip yazdırabilirsin.</small>
              </div>
              <div className="print-toolbar__actions">
                <button type="button" className="primary" onClick={runPrint}>
                  Yazdır
                </button>
                <button
                  type="button"
                  disabled={pdfBusy}
                  onClick={() => void exportPdf()}
                >
                  {pdfBusy ? 'Hazırlanıyor…' : 'PDF indir'}
                </button>
                <button type="button" onClick={() => setPrintInk(undefined)}>
                  Kapat
                </button>
              </div>
            </div>
            <div className="print-paper">
              <article className="print-sheet">
                <h1>{note.title.trim() || 'Başlıksız not'}</h1>
                <p className="print-meta">
                  {new Date(note.createdAt).toLocaleDateString('tr-TR', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                  {note.folder ? ` · ${note.folder}` : ''}
                  {note.tags.length
                    ? ` · ${note.tags.map((tag) => `#${tag}`).join(' ')}`
                    : ''}
                </p>
                <div
                  className="markdown"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(note.body) }}
                />
                {printInk && (
                  <img className="print-ink" src={printInk} alt="El yazısı" />
                )}
                {attachments.length > 0 && (
                  <ul className="print-attachments">
                    {attachments.map((attachment) => (
                      <li key={attachment.id}>{attachment.name}</li>
                    ))}
                  </ul>
                )}
              </article>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
