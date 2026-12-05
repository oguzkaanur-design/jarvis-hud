import {
  Component,
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createRoot } from 'react-dom/client'
import { toast, Toaster } from 'sonner'
import { syncWithToast } from './syncToast'
import type {
  AuthUser,
  Notebook,
  Note,
  PageColor,
  PageTemplate,
  SearchHit,
  SearchResponse,
} from '../shared/types'
import { api, postJson, setSessionToken, type LegacyExport } from './api'
import { NoteEditor } from './Editor'
import {
  copyText,
  downloadJson,
  downloadText,
  noteToMarkdown,
  noteToText,
  stampFilename,
} from './export'
import {
  THEMES,
  usePrefs,
  type FontFamily,
  type FontSize,
  type LayoutMode,
  type Prefs,
} from './prefs'
import {
  fold,
  searchNote,
  type MatchRange,
  type NoteSearchResult,
  type SearchLetters,
} from './search'
import { AiSettings } from './AiSettings'
import { AskNotesModal } from './AskNotes'
import { CommandPalette, type Command } from './CommandPalette'
import { VaultModal } from './Vault'
import { BackupSettings } from './Backup'
// The PDF pipeline (pdf-lib + fontkit) is heavy and only needed when someone
// prints a selection or a notebook, so it stays out of the first paint.
const BatchPrintModal = lazy(() =>
  import('./BatchPrint').then((module) => ({ default: module.BatchPrintModal })),
)
import { StorageSettings } from './Attachments'
import { optimizeImage } from './imageUpload'
import { parseKeepArchive } from './keepImport'
import { blockNoteParts, type SavedBlock } from './blocks'
import { useBlocks } from './useBlocks'
import { CapturePanel, StickyNote, type CaptureDraft } from './Capture'
import { DesktopNotes } from './DesktopNotes'
import { desktop, type WidgetMode } from './desktop'
import { takeSharedText } from './jarvisBridge'
import { captureParts } from './captureText'
import { selectTimerMinutes, startTimer } from './timer'
import { AccountDelete, SecuritySettings } from './Security'
import { installErrorReporting } from './errors'
import { TaskBoard } from './Tasks'
import { NoteListEmpty } from './emptyState'
import { InstallLinks } from './InstallLinks'
import { TemplateGallery, type GalleryStarter } from './TemplateGallery'
import { CalendarFeed } from './CalendarFeed'
import { countOpenTasks, setTaskDue, toggleTaskAt } from './taskList'
import { useNotes, type Filter, type SyncStatus } from './useNotes'
import { CITIES, cityById } from './cities'
import { rememberUser, useSession } from './useSession'
import { syncNativeReminders } from './reminders'
import { CalendarReminderRuntime } from './CalendarReminderRuntime'
import './style.css'
import './notes-classic.css'
// 2.1 controls (editor strip, template gallery, sort chips) style themselves,
// so both looks have them; the editorial identity loads on demand instead.
import './notes-2.1.css'
import './editorialAuth.css'
import { SpotlightTiltCard } from './jarvis/effects'
import { HudDock, HudHome } from './jarvis/HudHome'
import { EXIT_TAG, EXIT_TITLE, findExitNote } from './jarvis/exit'
import { FinanceScreen } from './jarvis/FinanceScreen'
import {
  GMAIL_URL,
  OUTLOOK_URL,
  DRIVE_URL,
} from './jarvis/JarvisModules'
import { setJarvisStyles } from './jarvis/styles'
import { useJarvisMotion } from './jarvis/motion'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'

// The Jarvis shell is the default surface. The notes screen removes this style
// element to expose the original Mürekkep layout underneath.
setJarvisStyles(true)

const SYNC_COPY: Record<SyncStatus, string> = {
  loading: 'Bağlanıyor…',
  syncing: 'Denetleniyor…',
  saving: 'Kaydediliyor…',
  synced: 'Tüm cihazlarda güncel',
  offline: 'Çevrimdışı — sırada bekliyor',
  error: 'Eşitlenemedi — yeniden denenecek',
}

/** The visible sort chips; the same three orders the old select offered. */
const SORTS: {
  id: 'updated' | 'created' | 'title'
  label: string
  short: string
}[] = [
  { id: 'updated', label: 'Son değişen', short: 'Tarih ↓' },
  { id: 'created', label: 'Oluşturulma', short: 'Yeni' },
  { id: 'title', label: 'Başlık', short: 'Ad ↓' },
]

const NAV: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tüm notlar' },
  { id: 'tasks', label: 'Yapılacaklar' },
  { id: 'pinned', label: 'Sabitlenenler' },
  { id: 'archive', label: 'Arşiv' },
  { id: 'trash', label: 'Çöp kutusu' },
]

type NoteTemplate = {
  id: string
  label: string
  hint: string
  build: () => Partial<Note>
}

const today = () =>
  new Date().toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

/** Starter pages so a new note does not always begin blank. */
const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: 'meeting',
    label: 'Toplantı',
    hint: 'Gündem, kararlar, yapılacaklar',
    build: () => ({
      title: `Toplantı — ${today()}`,
      template: 'lined' as PageTemplate,
      body: '## Katılımcılar\n\n- \n\n## Gündem\n\n1. \n\n## Kararlar\n\n- \n\n## Yapılacaklar\n\n- [ ] ',
    }),
  },
  {
    id: 'lesson',
    label: 'Ders',
    hint: 'Konu, notlar, sorular',
    build: () => ({
      title: `Ders notu — ${today()}`,
      template: 'lined-narrow' as PageTemplate,
      body: '## Konu\n\n\n## Notlar\n\n- \n\n## Anlamadıklarım\n\n- ',
    }),
  },
  {
    id: 'todo',
    label: 'Yapılacaklar',
    hint: 'Kontrol listesi sayfası',
    build: () => ({
      title: 'Yapılacaklar',
      template: 'checklist' as PageTemplate,
      body: '- [ ] \n- [ ] \n- [ ] ',
    }),
  },
  {
    id: 'diary',
    label: 'Günlük',
    hint: 'Bugünün sayfası',
    build: () => ({
      title: today(),
      template: 'lined' as PageTemplate,
      body: '## Bugün\n\n\n## İyi giden\n\n- \n\n## Yarın\n\n- ',
      pageColor: 'yellow' as PageColor,
    }),
  },
  {
    id: 'book',
    label: 'Kitap özeti',
    hint: 'Künye, özet, altını çizdiklerim',
    build: () => ({
      title: 'Kitap özeti',
      template: 'lined-narrow' as PageTemplate,
      body: '## Künye\n\n**Kitap:** \n**Yazar:** \n**Bitti:** \n\n## Kısa özet\n\n\n## Altını çizdiklerim\n\n> \n\n## Kendi notlarım\n\n- ',
    }),
  },
  {
    id: 'weekly',
    label: 'Haftalık plan',
    hint: 'Gün gün kontrol listesi',
    build: () => ({
      title: `Haftalık plan — ${today()}`,
      template: 'grid' as PageTemplate,
      body: '## Bu haftanın hedefi\n\n\n## Pazartesi\n\n- [ ] \n\n## Salı\n\n- [ ] \n\n## Çarşamba\n\n- [ ] \n\n## Perşembe\n\n- [ ] \n\n## Cuma\n\n- [ ] \n\n## Hafta sonu\n\n- [ ] \n\n## Değerlendirme\n\n',
    }),
  },
  {
    id: 'idea',
    label: 'Fikir',
    hint: 'Fikir, neden, sonraki adım',
    build: () => ({
      title: 'Fikir',
      template: 'dot' as PageTemplate,
      pageColor: 'mint' as PageColor,
      body: '## Fikir\n\n\n## Neden önemli\n\n- \n\n## Sonraki adım\n\n- [ ] ',
    }),
  },
]

/** The same seven starters, as page thumbnails for the gallery. */
const GALLERY_STARTERS: GalleryStarter[] = NOTE_TEMPLATES.map((template) => {
  const draft = template.build()
  return {
    id: template.id,
    label: template.label,
    hint: template.hint,
    template: draft.template ?? 'lined',
    pageColor: draft.pageColor ?? 'default',
  }
})

/** The second line gives a saved block a short, readable hint in the menu. */
const blockPreview = (text: string) => {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  return (lines[1] ?? 'Yeni nota ekle').slice(0, 48)
}

const RECENT_SEARCH_KEY = 'murekkep.searches.v1'

function readRecentSearches(): string[] {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(RECENT_SEARCH_KEY) ?? '[]',
    ) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .slice(0, 5)
  } catch {
    return []
  }
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl / ⌘ + N', 'Yeni boş not'],
  ['Ctrl / ⌘ + Shift + N', 'Hızlı yakalama (masaüstü uygulaması)'],
  ['Ctrl / ⌘ + Alt + S', 'Yapışkan not (masaüstü uygulaması)'],
  ['Ctrl / ⌘ + Shift + Space', 'Hızlı yakalama (web)'],
  ['Ctrl / ⌘ + F', 'Notlarda ara (editörde not içinde bul)'],
  ['Ctrl / ⌘ + Shift + F', 'Tüm notlarda ara'],
  ['Ctrl / ⌘ + Shift + E', 'Odak modu (yan panelleri gizle)'],
  ['Ctrl / ⌘ + H', 'Not içinde bul ve değiştir'],
  ['Ctrl / ⌘ + B', 'Kalın'],
  ['Ctrl / ⌘ + I', 'İtalik'],
  ['Ctrl / ⌘ + Z', 'Geri al'],
  ['Ctrl / ⌘ + Shift + Z', 'İleri al'],
  ['Ctrl / ⌘ + P', 'Yazdır'],
  ['Ctrl / ⌘ + Shift + P', 'PDF olarak kaydet (masaüstü)'],
  ['?', 'Bu listeyi aç'],
  ['Esc', 'Açık paneli kapat'],
]

const CARD_COLOR = (note: Note) => `note-card--${note.color}`

/** Samsung Notes-style date buckets for the card grid. */
function groupLabel(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  const day = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.round((day(now) - day(date)) / 86_400_000)
  if (days <= 0) return 'Bugün'
  if (days === 1) return 'Dün'
  if (days < 7) return 'Bu hafta'
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth())
    return 'Bu ay'
  return date.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })
}

function relative(timestamp: number) {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return 'az önce'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} dk önce`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} sa önce`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} gün önce`
  return new Date(timestamp).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
  })
}

function snippet(note: Note) {
  const text = note.body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\{color:#[0-9a-fA-F]{3,8}\}|\{\/color\}/g, ' ')
        .replace(/\{size:[0-9.]+\}|\{\/size\}/g, ' ')
    .replace(/\{font:[a-z][a-z0-9-]*\}|\{\/font\}/g, ' ')
    .replace(/\{u\}|\{\/u\}/g, ' ')
    .replace(/[#>*_`~|]/g, ' ') 
    .replace(/\s+/g, ' ')
    .trim()
  if (text) return text.slice(0, 120)
  if (note.ink.length) return 'El yazısı notu'
  return 'Henüz bir şey yazılmadı'
}

/** Wraps the matched spans without touching the original text. */
function markRanges(text: string, ranges: MatchRange[]): React.ReactNode {
  if (!ranges.length) return text
  const parts: React.ReactNode[] = []
  let last = 0
  for (const range of ranges) {
    if (range.start < last || range.end > text.length || range.end <= range.start)
      continue
    if (range.start > last) parts.push(text.slice(last, range.start))
    parts.push(
      <mark key={`${range.start}-${range.end}`}>
        {text.slice(range.start, range.end)}
      </mark>,
    )
    last = range.end
  }
  if (last === 0) return text
  parts.push(text.slice(last))
  return parts
}

function syncTone(status: SyncStatus) {
  return status === 'synced'
    ? 'ok'
    : status === 'offline' || status === 'error'
      ? 'bad'
      : 'busy'
}

function useWindowWidth() {
  const [width, setWidth] = useState(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth,
  )
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return width
}

/* ------------------------------- accounts ------------------------------- */

/** The only way in: the app's own e-mail and password account. */
function AuthScreen({
  onPassword,
  onRegister,
  onRetry,
}: {
  onPassword: (email: string, password: string) => Promise<void>
  onRegister: (email: string, password: string) => Promise<boolean>
  onRetry: () => Promise<void>
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function switchMode(next: 'signin' | 'signup') {
    setMode(next)
    setError('')
    setNotice('')
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (mode === 'signin') {
        await onPassword(email, password)
      } else if (!(await onRegister(email, password))) {
        setNotice(
          'Hesap oluşturuldu. Gelen kutundaki onay bağlantısına tıkla. Bağlantı “localhost” hatası gösteren bir sayfaya düşse bile e-postan onaylanmış olur: bu sayfaya dönüp aynı e-posta ve şifreyle giriş yapabilirsin.',
        )
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Giriş yapılamadı.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={NOTES_ONLY_APP ? 'auth auth--murekkep' : 'auth'}>
      <div className="landing">
        <header className="landing__top">
          <span className="landing__brand">
            <span className="jv-brand__orb" aria-hidden="true">
              {NOTES_ONLY_APP ? 'M' : 'J'}
            </span>
            {NOTES_ONLY_APP ? 'Mürekkep' : 'Jarvis'}
          </span>
          <span className="landing__badge">
            {NOTES_ONLY_APP ? 'Kişisel editoryal defter' : 'Kişisel asistan'}
          </span>
        </header>

        <main className="landing__main">
          <section>
            <p className="landing__eyebrow">
              {NOTES_ONLY_APP ? 'Kişisel defter' : 'Notlar modülü'}
            </p>
            <h1 className="landing__title">
              {NOTES_ONLY_APP ? 'Mürekkep' : 'Jarvis'}
            </h1>
            <p className="landing__lead">
              Aklındakiler tek yerde: notlar, çizimler, fotoğraflar ve PDF’ler.
              Telefonunda, tabletinde ve bilgisayarında aynı defter açılır.
            </p>
            <ul className="landing__feats">
              <li>Yazarken eşitlenir</li>
              <li>El yazısı · fotoğraf · PDF</li>
              <li>Uçtan uca kilitli notlar</li>
            </ul>
          </section>

          <section className="landing__card">
            <form onSubmit={submit} className="auth__form">
          <div className="tabs">
            <button
              type="button"
              className={mode === 'signin' ? 'on' : ''}
              onClick={() => switchMode('signin')}
            >
              Giriş yap
            </button>
            <button
              type="button"
              className={mode === 'signup' ? 'on' : ''}
              onClick={() => switchMode('signup')}
            >
              Hesap oluştur
            </button>
          </div>
          <h2>{mode === 'signup' ? 'Yeni hesap' : 'E-posta ile giriş'}</h2>
          <label>
            E-posta
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label>
            Şifre
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={
                mode === 'signup' ? 'new-password' : 'current-password'
              }
              minLength={6}
              required
            />
          </label>
          <button className="primary" type="submit" disabled={busy}>
            {busy
              ? 'Bekle…'
              : mode === 'signup'
                ? 'Hesap oluştur'
                : 'Giriş yap'}
          </button>
          {notice && (
            <p className="auth__hint" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="alert alert--inline">
              {error}
            </p>
          )}
          <p className="auth__hint">
            Notların bu hesaba bağlanır; aynı e-posta ve şifreyle her cihazdan
            giriş yaparsın.
          </p>
          <InstallLinks compact />
              <button type="button" className="link" onClick={() => void onRetry()}>
                Zaten giriş yaptım, yeniden dene
              </button>
            </form>
          </section>
        </main>

        <footer className="landing__foot">
          <span>
            {NOTES_ONLY_APP
              ? 'Mürekkep · dijital not defteri'
              : 'Jarvis · kişisel asistan'}
          </span>
          <span>{NOTES_ONLY_APP ? 'Yalnızca notlar' : 'Notlar modülü'}</span>
        </footer>
      </div>
    </div>
  )
}

/** Tiny line icons for the notebook rail; no icon package needed. */
function RailGlyph({
  name,
}: {
  name: 'home' | 'pen' | 'command' | 'lock' | 'plus'
}) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  if (name === 'home')
    return (
      <svg {...common}>
        <path d="M4 10.6 12 4l8 6.6V20h-6v-5.2h-4V20H4z" />
      </svg>
    )
  if (name === 'pen')
    return (
      <svg {...common}>
        <path d="m4.5 19.5 4.2-.9 9-9a2.4 2.4 0 0 0-3.4-3.4l-9 9z" />
        <path d="m13.2 7.3 3.5 3.5" />
      </svg>
    )
  if (name === 'command')
    return (
      <svg {...common}>
        <path d="M9 9h6v6H9z" />
        <path d="M9 9a2.5 2.5 0 1 0-2.5 2.5H9M15 9a2.5 2.5 0 1 1 2.5 2.5H15M9 15a2.5 2.5 0 1 0-2.5-2.5V15M15 15a2.5 2.5 0 1 1 2.5-2.5V15" />
      </svg>
    )
  if (name === 'lock')
    return (
      <svg {...common}>
        <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
        <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
      </svg>
    )
  return (
    <svg {...common}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function Rail({
  user,
  notes,
  filter,
  onFilter,
  counts,
  notebooks,
  tags,
  look,
  onNewMenu,
  onCapture,
  onNewNotebook,
  onManageNotebook,
  onCommands,
  onVault,
  onHome,
  onSettings,
  onSyncInfo,
  onSignOut,
  status,
  pending,
  open,
  a11yHidden,
  onClose,
  onCollapse,
}: {
  user: AuthUser
  notes: Note[]
  filter: Filter
  onFilter: (filter: Filter) => void
  counts: {
    all: number
    tasks: number
    pinned: number
    archive: number
    trash: number
  }
  notebooks: [string, number][]
  tags: [string, number][]
  /** Not defteri görünümü; Klasik'te 1.x marka satırı gösterilir. */
  look: Prefs['look']
  onNewMenu: () => void
  onCapture: () => void
  onNewNotebook: () => void
  onManageNotebook: (name: string) => void
  onCommands: () => void
  onVault: () => void
  onHome: () => void
  onSettings: () => void
  onSyncInfo: () => void
  onSignOut: () => void
  status: SyncStatus
  pending: number
  open: boolean
  a11yHidden: boolean
  onClose: () => void
  /** Closes the desktop rail in place; narrow screens use the drawer instead. */
  onCollapse: () => void
}) {
  const initials = (user.name || user.email)
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toLocaleUpperCase('tr')
  const closeRef = useRef<HTMLButtonElement>(null)

  // Opening the drawer moves focus into it, so keyboard users do not tab
  // through the page behind the scrim.
  useEffect(() => {
    if (open && !a11yHidden) closeRef.current?.focus()
  }, [open, a11yHidden])

  return (
    <aside
      id="murekkep-rail"
      className={open ? 'rail rail--open' : 'rail'}
      aria-hidden={a11yHidden || undefined}
      inert={a11yHidden}
    >
      <div className="rail__brand">
        <span className="brand__mark" aria-hidden="true">
          M
        </span>
        <div>
          <strong>Mürekkep</strong>
          <small>
            {look === 'klasik' ? 'Her cihazda aynı defter' : 'Editoryal defter'}
          </small>
        </div>
        <button
          type="button"
          className="icon-btn rail__close"
          ref={closeRef}
          onClick={onClose}
          aria-label="Menüyü kapat"
        >
          ×
        </button>
        <button
          type="button"
          className="icon-btn rail__collapse"
          onClick={onCollapse}
          title="Kenar menüsünü gizle"
          aria-label="Kenar menüsünü gizle"
        >
          ‹
        </button>
      </div>

      {!NOTES_ONLY_APP && (
        <button
          type="button"
          className="quick-capture quick-capture--board"
          onClick={onHome}
        >
          <RailGlyph name="home" /> Jarvis panosu
        </button>
      )}

      <button
        type="button"
        className="new-note"
        onClick={onNewMenu}
        title="Yeni not: boş başla, şablon veya blok seç"
        aria-haspopup="menu"
      >
        <RailGlyph name="plus" /> Yeni not
      </button>

      <div className="rail__quick">
        <button
          type="button"
          className="quick-capture"
          onClick={onCapture}
          title="Hızlı yakalama (Ctrl/⌘+Shift+Space)"
        >
          <RailGlyph name="pen" /> Hızlı yakalama
        </button>
        <button
          type="button"
          className="quick-capture"
          onClick={onCommands}
          title="Komut paleti (Ctrl/⌘+K)"
        >
          <RailGlyph name="command" /> Komutlar
        </button>
      </div>
      <button
        type="button"
        className="quick-capture quick-capture--vault"
        onClick={onVault}
        title="Kilitli notlar (uçtan uca şifreli)"
      >
        <RailGlyph name="lock" /> Kilitli notlar
      </button>

      <nav className="rail__nav">
        <p className="rail__label">Kitaplık</p>
        {NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            className={filter === item.id ? 'rail__link on' : 'rail__link'}
            onClick={() => {
              onFilter(item.id)
              onClose()
            }}
          >
            <span>{item.label}</span>
            <em>{counts[item.id as keyof typeof counts]}</em>
          </button>
        ))}

        <p className="rail__label">
          Defterler
          <button type="button" onClick={onNewNotebook} title="Yeni defter">
            ＋
          </button>
        </p>
        {notebooks.length === 0 && (
          <p className="rail__empty">Henüz defter yok.</p>
        )}
        {notebooks.map(([name, count], index) => (
          <div
            className={`rail__row rail__row--${['clay', 'sage', 'ochre', 'slate'][index % 4]}`}
            key={name}
          >
            <button
              type="button"
              className={
                filter === `folder:${name}` ? 'rail__link on' : 'rail__link'
              }
              onClick={() => {
                onFilter(`folder:${name}`)
                onClose()
              }}
            >
              <span className="rail__tab" aria-hidden="true" />
              <span>{name}</span>
              <em>{count}</em>
            </button>
            <button
              type="button"
              className="rail__more"
              title={`${name} defterini düzenle`}
              aria-label={`${name} defterini düzenle`}
              onClick={() => onManageNotebook(name)}
            >
              ⋯
            </button>
          </div>
        ))}

        {tags.length > 0 && (
          <>
            <p className="rail__label">Etiketler</p>
            <div className="rail__tags">
              {tags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  className={filter === `tag:${tag}` ? 'tag tag--on' : 'tag'}
                  onClick={() => {
                    onFilter(filter === `tag:${tag}` ? 'all' : `tag:${tag}`)
                    onClose()
                  }}
                >
                  #{tag}
                  <em>{count}</em>
                </button>
              ))}
            </div>
          </>
        )}
      </nav>

      <div className="rail__foot">
        <button type="button" className="sync-line" onClick={onSyncInfo}>
          <span className={`sync-dot sync-dot--${syncTone(status)}`} />
          <span>
            {SYNC_COPY[status]}
            {pending > 0 ? ` · ${pending} bekliyor` : ''}
          </span>
        </button>
        <div className="rail__account">
          <span className="avatar">{initials || 'M'}</span>
          <div className="rail__identity">
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>
          <button type="button" className="link" onClick={onSettings}>
            Ayarlar
          </button>
        </div>
        <button type="button" className="rail__signout link" onClick={onSignOut}>
          Çıkış yap
        </button>
      </div>
      <span className="sr-only">
        {notes.length} not yüklendi
      </span>
    </aside>
  )
}

/* -------------------------------- modals -------------------------------- */

function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card">
        <header className="modal__head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ×
          </button>
        </header>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  )
}

function SettingsModal({
  prefs,
  onPrefs,
  user,
  stats,
  onBackup,
  onRestore,
  onLegacyImport,
  legacyBusy,
  onExportMarkdown,
  onImportMarkdown,
  onImportKeep,
  keepBusy,
  keepProgress,
  onSignOut,
  onClose,
}: {
  prefs: Prefs
  onPrefs: (patch: Partial<Prefs>) => void
  user: AuthUser
  stats: {
    notes: number
    notebooks: number
    tags: number
    words: number
    ink: number
    pinned: number
  }
  onBackup: () => void
  onRestore: (file?: File) => void
  onLegacyImport: () => void
  legacyBusy: boolean
  onExportMarkdown: () => void
  onImportMarkdown: (files?: FileList) => void
  onImportKeep: (files?: File | File[]) => void
  keepBusy: boolean
  /** Canlı ilerleme metni: "Notlar okunuyor 120/640". */
  keepProgress: string
  onSignOut: () => void
  onClose: () => void
}) {
  return (
    <Modal title="Ayarlar" onClose={onClose}>
      <section className="setting">
        <h3>Tema ve HUD</h3>
        <div className="theme-grid">
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={`theme-card ${prefs.theme === theme.id ? 'theme-card--on' : ''}`}
              onClick={() => onPrefs({ theme: theme.id })}
            >
              <span
                className="theme-card__preview"
                style={{
                  background: theme.color,
                  borderColor: theme.accent,
                }}
              >
                <span style={{ background: theme.accent }} />
              </span>
              <span className="theme-card__name">{theme.name}</span>
            </button>
          ))}
        </div>
        <p className="setting__hint">
          HUD için önerilen: <strong>Gece</strong>. Gündüz buz mavisi, Gizli /
          Ajan ise siyah-zümrüt paleti kullanır.
        </p>
      </section>

      <section className="setting">
        <h3>Görünüm</h3>
        <div className="setting__actions">
          <button
            type="button"
            className={`ghost ${prefs.look === 'editoryal' ? 'ghost--on' : ''}`}
            aria-pressed={prefs.look === 'editoryal'}
            onClick={() => onPrefs({ look: 'editoryal' })}
          >
            Editoryal (2.0)
          </button>
          <button
            type="button"
            className={`ghost ${prefs.look === 'klasik' ? 'ghost--on' : ''}`}
            aria-pressed={prefs.look === 'klasik'}
            onClick={() => onPrefs({ look: 'klasik' })}
          >
            Klasik
          </button>
        </div>
        <p className="setting__hint">
          <strong>Klasik</strong>, 2.0 öncesi defter görünümü: Inter gövde, yeşil
          vurgu, numarasız menü ve yuvarlak not kartları. Tema renkleri (Kâğıt,
          Gece…) iki görünümde de geçerli.
        </p>
      </section>

      <section className="setting">
        <h3>Konum ve saat</h3>
        <div className="setting__row">
          <span>Şehir</span>
          <select
            className="setting__select"
            value={prefs.city}
            onChange={(event) => onPrefs({ city: event.target.value })}
            aria-label="HUD şehri ve saat dilimi"
          >
            {CITIES.map((city) => (
              <option key={city.id} value={city.id}>
                {city.name} · {city.tz.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>
        <p className="setting__hint">
          Hava durumu, saat, takvim ve dünya saatleri seçilen şehre göre
          güncellenir. Notlar ve defterler değişmez.
        </p>
      </section>

      <section className="setting">
        <h3>Görev hatırlatıcıları</h3>
        <CalendarFeed />
      </section>

      <section className="setting">
        <h3>Yazı</h3>
        <div className="setting__row">
          <span>Yazı tipi</span>
          <div className="segmented">
            {(
              [
                ['serif', 'Serif'],
                ['sans', 'Sans'],
              ] as [FontFamily, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={prefs.fontFamily === value ? 'on' : ''}
                onClick={() => onPrefs({ fontFamily: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="setting__row">
          <span>Yazı boyutu</span>
          <div className="segmented">
            {(
              [
                ['sm', 'Küçük'],
                ['md', 'Orta'],
                ['lg', 'Büyük'],
              ] as [FontSize, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={prefs.fontSize === value ? 'on' : ''}
                onClick={() => onPrefs({ fontSize: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="setting">
        <h3>Düzen</h3>
        <div className="setting__row">
          <span>Masaüstü düzeni</span>
          <div className="segmented">
            {(
              [
                ['auto', 'Otomatik'],
                ['wide', 'Masaüstü'],
              ] as [LayoutMode, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={prefs.layout === value ? 'on' : ''}
                onClick={() => onPrefs({ layout: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="setting__hint">
          Masaüstü düzeni, menü + liste + editörü yan yana açar ve tabletlerde de
          daha erken devreye girer.
        </p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={prefs.penOnly}
            onChange={(event) => onPrefs({ penOnly: event.target.checked })}
          />
          El yazısında yalnızca kalemi kabul et
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={prefs.autoContrast}
            onChange={(event) =>
              onPrefs({ autoContrast: event.target.checked })
            }
          />
          Sayfa rengine göre yazıyı otomatik koyulaştır
        </label>
      </section>

      <section className="setting">
        <h3>Arama</h3>
        <div className="setting__row">
          <span>Benzer kelime eşiği</span>
          <div className="segmented">
            {([2, 3, 4] as SearchLetters[]).map((value) => (
              <button
                key={value}
                type="button"
                className={prefs.searchLetters === value ? 'on' : ''}
                onClick={() => onPrefs({ searchLetters: value })}
              >
                {value} harf
              </button>
            ))}
          </div>
        </div>
        <p className="setting__hint">
          Not içindeki bulma çubuğunda yakın kelimeler için en az kaç harfin
          ortak olması gerektiğini seçer. 2 daha çok sonuç bulur, 4 daha
          isabetli eşleşir. Tüm notlarda arama sunucuda Türkçe kurallarıyla
          yapılır.
        </p>
      </section>

      <AiSettings
        provider={prefs.aiProvider}
        onChange={(value) => onPrefs({ aiProvider: value })}
      />

      <section className="setting">
        <h3>Defterin</h3>
        <div className="stat-grid">
          {(
            [
              [stats.notes, 'not'],
              [stats.notebooks, 'defter'],
              [stats.tags, 'etiket'],
              [stats.words.toLocaleString('tr-TR'), 'kelime'],
              [stats.ink, 'çizim'],
              [stats.pinned, 'sabit'],
            ] as [number | string, string][]
          ).map(([value, label]) => (
            <div key={label}>
              <strong>{value}</strong>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="setting">
        <h3>Yedekleme</h3>
        <div className="setting__actions">
          <button type="button" className="ghost" onClick={onBackup}>
            Yedeği indir (.json)
          </button>
          <label className="ghost file-label">
            Yedekten geri yükle
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                onRestore(event.target.files?.[0])
                event.target.value = ''
              }}
            />
          </label>
          <button type="button" className="ghost" onClick={onExportMarkdown}>
            Tüm notları Markdown indir
          </button>
          <label className="ghost file-label">
            Markdown içe aktar
            <input
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              multiple
              hidden
              onChange={(event) => {
                onImportMarkdown(event.target.files ?? undefined)
                event.target.value = ''
              }}
            />
          </label>
          <label className="ghost file-label">
            {keepBusy
              ? keepProgress || 'Google Keep aktarılıyor…'
              : 'Google Keep (.zip) içe aktar'}
            <input
              type="file"
              multiple
              aria-label="Google Keep arşivi seç"
              disabled={keepBusy}
              onChange={(event) => {
                onImportKeep(
                  event.target.files ? Array.from(event.target.files) : undefined,
                )
                event.target.value = ''
              }}
            />
          </label>
        </div>
        <p className="setting__hint">
          <strong>Eski sürümden geçiyorsan:</strong> yerel sürümde “Yedeği indir
          (.json)” ile aldığın dosyayı burada “Yedekten geri yükle” ile seç.
          Notlar önce bu cihazda görünür, birkaç saniye içinde hesabına
          eşitlenir. Aynı dosyayı ikinci kez yüklemek zararsızdır; mevcut
          notların silinmez. Eklerin dosya içeriği yedeğe girmez.
        </p>
        <button
          type="button"
          className="ghost"
          onClick={onLegacyImport}
          disabled={legacyBusy}
        >
          {legacyBusy
            ? 'Eski notlar aranıyor…'
            : 'Eski sürümdeki notları getir'}
        </button>
        <p className="setting__hint">
          Supabase'den önceki sürümün veritabanı hâlâ sunucuya bağlıysa notları
          oradan çeker. Aynı notlar iki kez eklenmez.
        </p>
        <p className="setting__hint">
          Yedek; notları, el yazısını, defterleri ve etiketleri içerir. Geri
          yükleme yalnızca daha yeni kayıtları ekler, mevcut notlarını silmez.
          Markdown içe aktarma her dosyayı ayrı bir not yapar; ilk başlık notun
          başlığı olur. Google Keep için Takeout zip'ini seç: notlar, listeler,
          etiketler, arşiv/çöp durumu ve görsel ekler “Google Keep” defterine
          aktarılır. Çöpteki notlar 30 gün sonra kendiliğinden temizlenir.
          Takeout'un verdiği .tgz de olur; arşiv birden çok parçaya bölündüyse
          hepsini birlikte seçebilirsin.
        </p>
        <BackupSettings />
      </section>

      <StorageSettings />

      <SecuritySettings email={user.email} />

      <section className="setting">
        <h3>Hesap</h3>
        <p className="setting__account">
          <strong>{user.name}</strong>
          <span>{user.email}</span>
        </p>
        <p className="setting__hint">
          Aynı e-posta ve şifreyle diğer cihazlarından giriş yaptığında notların
          otomatik gelir.
        </p>
        <button className="ghost ghost--danger" onClick={onSignOut}>
          Çıkış yap
        </button>
        <AccountDelete email={user.email} onDeleted={onSignOut} />
      </section>

      <section className="setting">
        <h3>Uygulamalar</h3>
        <InstallLinks />
        <p className="setting__hint">
          Telefonda tek dokunuşla kurulur. Mürekkep notlar uygulaması, Korb ise
          alışveriş uygulaması; ikisi ayrı kurulur. Kurulum dosyaları sitenin
          kökünde yayınlanır; yenisi çıktığında bağlantı kendiliğinden güncellenir.
        </p>
      </section>
    </Modal>
  )
}

function SyncModal({
  status,
  syncedAt,
  pending,
  pendingNotes,
  error,
  notesCount,
  onSync,
  onDemo,
  onClose,
}: {
  status: SyncStatus
  syncedAt: number | null
  pending: number
  pendingNotes: { id: string; title: string; deleted: boolean }[]
  error: string
  notesCount: number
  onSync: () => void
  /** `?sync-demo` only: watch the success toast without a live backend. */
  onDemo?: () => void
  onClose: () => void
}) {
  const waiting = pendingNotes.filter((note) => !note.deleted)
  const removals = pendingNotes.length - waiting.length
  return (
    <Modal title="Senkronizasyon" onClose={onClose}>
      <div className="sync-hero">
        <span className={`sync-dot sync-dot--${syncTone(status)}`} />
        <strong>{SYNC_COPY[status]}</strong>
        <span>
          {syncedAt
            ? `Son eşitleme ${new Date(syncedAt).toLocaleTimeString('tr-TR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}`
            : 'Henüz eşitlenmedi'}
        </span>
      </div>

      <div className="sync-pending">
        <div className="sync-pending__head">
          <strong>Bekleyen notlar</strong>
          <span>{waiting.length}</span>
        </div>
        {waiting.length ? (
          <ul className="sync-pending__list">
            {waiting.slice(0, 6).map((note) => (
              <li key={note.id}>{note.title}</li>
            ))}
          </ul>
        ) : (
          <p className="setting__hint">Bekleyen not yok.</p>
        )}
        {waiting.length > 6 && (
          <p className="setting__hint">+{waiting.length - 6} not daha</p>
        )}
        {removals > 0 && (
          <p className="setting__hint">
            {removals} silme kaydı da gönderilecek.
          </p>
        )}
      </div>

      <ol className="sync-steps">
        <li>
          <strong>Yazarken</strong> Her tuş vuruşu önce bu cihazın hafızasına
          yazılır, yani bağlantı kopsa bile notun kaybolmaz.
        </li>
        <li>
          <strong>Yarım saniye sonra</strong> Bekleyen değişiklikler tek bir
          istekle sunucuya gönderilir; sunucu her not için yeni bir sürüm numarası
          üretir.
        </li>
        <li>
          <strong>Aynı istekte</strong> Son eşitlemeden sonra başka cihazlarda
          değişen notlar geri alınır. Böylece iki yön de tek turda tamamlanır.
        </li>
        <li>
          <strong>Otomatik kontrol</strong> Uygulamayı her açtığında, sekmeye
          döndüğünde, pencereye tıkladığında ve 7 saniyede bir sessizce kontrol
          edilir.
        </li>
        <li>
          <strong>Başka sekme</strong> Aynı tarayıcıda açık diğer sekmeler
          değişikliği anında öğrenir.
        </li>
      </ol>

      <dl className="sync-stats">
        <div>
          <dt>Bekleyen değişiklik</dt>
          <dd>{pending}</dd>
        </div>
        <div>
          <dt>Cihazdaki not</dt>
          <dd>{notesCount}</dd>
        </div>
      </dl>

      {error && <p className="alert alert--inline">{error}</p>}

      <button className="primary" onClick={onSync}>
        Şimdi eşitle
      </button>
      {onDemo && (
        <button type="button" className="ghost" onClick={onDemo}>
          Başarılı eşitleme toast’ını dene (demo)
        </button>
      )}
      <p className="setting__hint">
        Silinen notlar “mezar taşı” olarak yayılır; bu yüzden başka bir cihazda
        yeniden belirmez. Aynı notu iki cihazda aynı anda düzenlersen son kaydeden
        kazanır.
      </p>
    </Modal>
  )
}

const WHY: Record<SearchHit['why'], string> = {
  title: 'Başlıkta',
  body: 'Metinde',
  tag: 'Etikette',
  folder: 'Defterde',
}

function SearchModal({
  notes,
  notebooks,
  tags,
  initialQuery = '',
  onOpen,
  onClose,
}: {
  notes: Note[]
  notebooks: [string, number][]
  tags: [string, number][]
  initialQuery?: string
  onOpen: (noteId: string, query: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(initialQuery)
  const [folder, setFolder] = useState('')
  const [tag, setTag] = useState('')
  const [onlyTitle, setOnlyTitle] = useState(false)
  const [recent, setRecent] = useState<string[]>(readRecentSearches)
  const [state, setState] = useState<{
    status: 'idle' | 'searching' | 'done' | 'offline'
    hits: SearchHit[]
    total: number
    scanned: number
    relaxed: boolean
    error: string
  }>({
    status: 'idle',
    hits: [],
    total: 0,
    scanned: 0,
    relaxed: false,
    error: '',
  })
  const inputRef = useRef<HTMLInputElement>(null)

  // The server owns the index, so notes outside this device's 200-note window
  // are still searched. On a dropped connection the device cache is searched.
  useEffect(() => {
    const needle = value.trim()
    if (!needle) {
      setState({
        status: 'idle',
        hits: [],
        total: 0,
        scanned: 0,
        relaxed: false,
        error: '',
      })
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setState((current) => ({ ...current, status: 'searching', error: '' }))
      try {
        const data = await api<SearchResponse>('/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            q: needle,
            folder,
            tag,
            onlyTitle,
            limit: 40,
          }),
          signal: controller.signal,
        })
        setState({
          status: 'done',
          hits: data.hits,
          total: data.total,
          scanned: data.scanned,
          relaxed: data.relaxed,
          error: '',
        })
      } catch {
        if (controller.signal.aborted) return
        const pool = notes.filter((note) => {
          if (note.deleted) return false
          if (folder && note.folder !== folder) return false
          if (tag && !note.tags.includes(tag)) return false
          return true
        })
        const localHits: SearchHit[] = []
        for (const note of pool) {
          const result = searchNote(note, needle, 3, onlyTitle)
          if (!result) continue
          localHits.push({
            noteId: result.noteId,
            title: note.title,
            folder: note.folder,
            tags: note.tags,
            archived: note.archived,
            updatedAt: note.updatedAt,
            snippet: result.snippet,
            snippetRanges: result.snippetRanges,
            titleRanges: result.titleRanges,
            why: result.field === 'tags' ? 'tag' : result.field,
            score: result.score,
          })
        }
        setState({
          status: 'offline',
          hits: localHits.sort((left, right) => right.score - left.score),
          total: localHits.length,
          scanned: pool.length,
          relaxed: false,
          error: 'Çevrimdışı: yalnızca bu cihazdaki notlar arandı.',
        })
      }
    }, 220)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [notes, value, folder, tag, onlyTitle])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const remember = (term: string) => {
    const needle = term.trim()
    if (!needle) return
    setRecent((current) => {
      const lowered = needle.toLocaleLowerCase('tr')
      const next = [
        needle,
        ...current.filter(
          (item) => item.toLocaleLowerCase('tr') !== lowered,
        ),
      ].slice(0, 5)
      try {
        window.localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next))
      } catch {
        // Recent searches are a convenience only.
      }
      return next
    })
  }

  const hits = state.hits

  return (
    <Modal title="Tüm notlarda ara" onClose={onClose}>
      <div className="search-panel">
        <input
          ref={inputRef}
          className="search-panel__input"
          type="search"
          value={value}
          placeholder="Kelime yaz: “ışık”, “istanbul”, “kitap”…"
          aria-label="Tüm notlarda ara"
          autoFocus
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && hits[0]) {
              event.preventDefault()
              remember(value)
              onOpen(hits[0].noteId, value.trim())
            }
          }}
        />
        <div className="search-panel__filters">
          <select
            value={folder}
            aria-label="Deftere göre filtrele"
            onChange={(event) => setFolder(event.target.value)}
          >
            <option value="">Tüm defterler</option>
            {notebooks.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
          <select
            value={tag}
            aria-label="Etikete göre filtrele"
            onChange={(event) => setTag(event.target.value)}
          >
            <option value="">Tüm etiketler</option>
            {tags.map(([name, count]) => (
              <option key={name} value={name}>
                #{name} ({count})
              </option>
            ))}
          </select>
          <label className="search-panel__toggle">
            <input
              type="checkbox"
              checked={onlyTitle}
              onChange={(event) => setOnlyTitle(event.target.checked)}
            />
            Sadece başlıkta
          </label>
        </div>

        {!value.trim() && recent.length > 0 && (
          <div className="search-panel__recent">
            <span>Son aramalar</span>
            {recent.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => setValue(term)}
              >
                {term}
              </button>
            ))}
          </div>
        )}

        <p className="search-panel__hint">
          Sunucudaki bütün notlarda arar; bu cihaza indirilen son 200 notla
          sınırlı değildir. Büyük/küçük harf, İ/ı, aksan ve ek farkı gözetilmez.
        </p>

        {state.status !== 'idle' && (
          <div className="search-panel__status" aria-live="polite">
            <span>
              {state.status === 'searching'
                ? 'Sunucudaki tüm notlarda aranıyor…'
                : state.status === 'offline'
                  ? `${hits.length} sonuç · bu cihazdaki ${state.scanned} not`
                  : `${hits.length} sonuç · ${state.scanned} notta arandı`}
            </span>
            {state.status === 'searching' && (
              <span
                className="search-panel__progress search-panel__progress--busy"
                aria-hidden="true"
              >
                <span />
              </span>
            )}
          </div>
        )}

        {state.relaxed && (
          <p className="search-panel__hint search-panel__hint--relaxed">
            Tüm kelimeleri birlikte içeren not yok; kelimelerden en az birini
            içeren sonuçlar gösteriliyor.
          </p>
        )}

        {state.error && (
          <p className="search-panel__hint search-panel__hint--offline">
            {state.error}
          </p>
        )}

        {state.status !== 'idle' &&
          state.status !== 'searching' &&
          hits.length === 0 &&
          value.trim() && (
            <p className="search-panel__empty">
              Eşleşen not yok. “{value.trim()}” için başka bir kelime dene.
            </p>
          )}

        {hits.length > 0 && (
          <div className="search-panel__results">
            {hits.map((hit) => (
              <button
                key={hit.noteId}
                type="button"
                className="search-hit"
                onClick={() => {
                  remember(value)
                  onOpen(hit.noteId, value.trim())
                }}
              >
                <span className="search-hit__head">
                  <strong>
                    {markRanges(
                      hit.title.trim() || 'Başlıksız not',
                      hit.titleRanges,
                    )}
                  </strong>
                  <time dateTime={new Date(hit.updatedAt).toISOString()}>
                    {relative(hit.updatedAt)}
                  </time>
                </span>
                <span className="search-hit__snippet">
                  {markRanges(hit.snippet, hit.snippetRanges)}
                </span>
                <span className="search-hit__meta">
                  {hit.folder && <span>{hit.folder}</span>}
                  {hit.tags.slice(0, 2).map((name) => (
                    <span key={name}>#{name}</span>
                  ))}
                  {hit.archived && <span>Arşiv</span>}
                  <span className="search-hit__why">{WHY[hit.why]}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ------------------------------- workspace ------------------------------- */

function AuraHome({
  label,
  notes,
  total,
  sort,
  query,
  onQuery,
  onSort,
  onOpen,
  onNew,
  onSearchAll,
  onMenu,
}: {
  label: string
  notes: Note[]
  total: number
  sort: 'updated' | 'created' | 'title'
  query: string
  onQuery: (value: string) => void
  onSort: (value: 'updated' | 'created' | 'title') => void
  onOpen: (id: string) => void
  onNew: () => void
  onSearchAll: () => void
  onMenu?: () => void
}) {
  const folders = new Set(notes.map((note) => note.folder).filter(Boolean))

  return (
    <div className="aura-home" data-lenis-prevent>
      {onMenu && (
        <button
          type="button"
          className="aura-menu"
          onClick={onMenu}
          aria-label="Menü"
        >
          ☰
        </button>
      )}
      <header className="aura-hero">
        <p className="aura-hero__eyebrow">Mürekkep · Notlar</p>
        <h1 className="aura-hero__title">
          Aklındakiler,
          <br />
          <span>tek yerde.</span>
        </h1>
        <p className="aura-hero__lead">
          {label} görünümü. Bir karta dokun, okumaya geç; yazdıkların yarım
          saniye içinde kaydedilir ve diğer cihazlarına eşitlenir.
        </p>
        <div className="aura-hero__row">
          <button
            type="button"
            className="primary aura-orbit"
            onClick={onNew}
          >
            Yeni not
          </button>
          <label className="aura-search">
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              value={query}
              placeholder="Notlarında ara…"
              aria-label="Notlarda ara"
              onChange={(event) => onQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && query.trim()) {
                  event.preventDefault()
                  onSearchAll()
                }
              }}
            />
          </label>
          <select
            className="sort"
            value={sort}
            aria-label="Sıralama"
            onChange={(event) =>
              onSort(event.target.value as 'updated' | 'created' | 'title')
            }
          >
            <option value="updated">Son değişen</option>
            <option value="created">Oluşturulma</option>
            <option value="title">Başlık</option>
          </select>
        </div>
        <ul className="aura-stats">
          <li>
            <strong>{notes.length}</strong>
            <span>not</span>
          </li>
          <li>
            <strong>{total}</strong>
            <span>toplam</span>
          </li>
          <li>
            <strong>{folders.size}</strong>
            <span>defter</span>
          </li>
        </ul>
      </header>

      <section className="aura-bento" aria-label="Notlar">
        {notes.length === 0 && (
          <p className="aura-bento__empty">
            {query
              ? 'Aramanla eşleşen not yok.'
              : 'Burada henüz not yok. “Yeni not” ile başla.'}
          </p>
        )}
        {notes.slice(0, 18).map((note, index) => (
          <SpotlightTiltCard
            key={note.id}
            className={[
              `bento-card--${note.color}`,
              index === 0 ? 'bento-card--hero' : '',
              index % 7 === 3 ? 'bento-card--tall' : '',
              index % 5 === 2 ? 'bento-card--wide' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => onOpen(note.id)}
            ariaLabel={note.title.trim() || 'Başlıksız not'}
          >
            <span className="bento-card__arrow" aria-hidden="true">
              ↗
            </span>
            <span className="bento-card__top">
              <span className="bento-card__title">
                {note.title.trim() || 'Başlıksız not'}
              </span>
              {note.pinned && !note.deleted && (
                <span className="bento-card__pin" aria-label="Sabitlendi">
                  ★
                </span>
              )}
            </span>
            <span className="bento-card__snippet">{snippet(note)}</span>
            <span className="bento-card__foot">
              <time dateTime={new Date(note.updatedAt).toISOString()}>
                {relative(note.updatedAt)}
              </time>
              <span className="bento-card__chips">
                {note.folder && <span>{note.folder}</span>}
                {note.tags.slice(0, 1).map((tag) => (
                  <span key={tag}>#{tag}</span>
                ))}
              </span>
            </span>
          </SpotlightTiltCard>
        ))}
      </section>
    </div>
  )
}

function Welcome({
  onNew,
  hasNotes,
}: {
  onNew: () => void
  hasNotes: boolean
}) {
  return (
    <div className="welcome">
      <p className="eyebrow">Kişisel defter</p>
      <h1>
        Düşüncelerin,
        <br />
        her cihazda.
      </h1>
      <p className="welcome__lead">
        {hasNotes
          ? 'Soldaki listeden bir not seç ya da yeni bir tane aç. Yazdıkların yarım saniye içinde kaydedilir ve diğer cihazlarına eşitlenir.'
          : 'İlk notunu aç; yazdıkların yarım saniye içinde kaydedilir ve diğer cihazlarına eşitlenir.'}
      </p>
      <button type="button" className="primary" onClick={onNew}>
        {hasNotes ? 'Yeni not' : 'İlk notunu oluştur'}
      </button>
      <div className="welcome__grid">
        <div>
          <strong>El yazısı</strong>
          <span>Kalem, fosforlu ve silgi; basınca duyarlı çizgi.</span>
        </div>
        <div>
          <strong>Fotoğraf ve PDF</strong>
          <span>Ekleyip notta sakla, PDF’i uygulama içinde aç.</span>
        </div>
        <div>
          <strong>Dışa aktar</strong>
          <span>PDF olarak yazdır, TXT indir, panoya kopyala.</span>
        </div>
      </div>
    </div>
  )
}

/**
 * The notes-only Android app is the same deployment opened with `?app=notes`.
 * That app is "sadece notlar": no Jarvis HUD (home, search, calendar, finance,
 * shopping, Drive), no shopping capture target — the note list is home.
 */
const NOTES_ONLY_APP =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('app') === 'notes'

/**
 * `?sync-demo` adds a button that runs the real sync toast against a resolved
 * round. A machine without a configured backend can never reach the success
 * path otherwise, and that path is the one worth watching.
 */
const SYNC_DEMO =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('sync-demo')

function Workspace({
  user,
  onSignOut,
}: {
  user: AuthUser
  onSignOut: () => Promise<void>
}) {
  const [prefs, setPrefs] = usePrefs(user.id)
  const store = useNotes(user.id)
  const width = useWindowWidth()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'updated' | 'created' | 'title'>('updated')
  const [activeId, setActiveId] = useState<string | null>(() => {
    // Reopening the app on a computer should land on the note you were writing.
    if (typeof window === 'undefined' || window.innerWidth < 760) return null
    try {
      return window.localStorage.getItem(`murekkep.last.${user.id}`)
    } catch {
      return null
    }
  })
  // The selected id can outlive its note (deleted on another device, or a
  // stale ?open= link). Focus mode may only exist around a real editor.
  const activeNote = activeId ? (store.notes[activeId] ?? null) : null
  const hasOpenNote = Boolean(activeNote)
  /** A reminder notification opens the shell with ?open=<note id>. */
  const [pendingOpen] = useState<string | null>(() => {
    const id = new URLSearchParams(window.location.search).get('open')
    return id && /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : null
  })
  const [libraryOpen, setLibraryOpen] = useState(
    () => activeId !== null || NOTES_ONLY_APP,
  )
  const [financeOpen, setFinanceOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const [railHidden, setRailHidden] = useState(false)
  const [listHidden, setListHidden] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const railButtonRef = useRef<HTMLButtonElement>(null)

  // Closing the drawer returns focus to the control that opened it instead of
  // dropping keyboard users on <body>.
  const closeRail = () => {
    setRailOpen(false)
    window.requestAnimationFrame(() => railButtonRef.current?.focus())
  }
  const [settings, setSettings] = useState(false)
  const [syncInfo, setSyncInfo] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkTag, setBulkTag] = useState('')
  const [legacyBusy, setLegacyBusy] = useState(false)
  const [keepBusy, setKeepBusy] = useState(false)
  const [keepProgress, setKeepProgress] = useState('')
  const [askOpen, setAskOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [vaultOpen, setVaultOpen] = useState(false)
  const [hudCalendarOpen, setHudCalendarOpen] = useState(false)
  const [hudWeatherOpen, setHudWeatherOpen] = useState(false)
  const [hudPickerOpen, setHudPickerOpen] = useState(false)
  const [hudAccountOpen, setHudAccountOpen] = useState(false)

  // Notes are the original Mürekkep app. Its own stylesheet must win, so the
  // Jarvis shell styles are removed while this screen is open.
  useLayoutEffect(() => {
    setJarvisStyles(!libraryOpen)
    return () => setJarvisStyles(true)
  }, [libraryOpen])

  // Anything that opens a note belongs to the notes screen, whether it came
  // from the HUD, a search result or a notification.
  useEffect(() => {
    if (!activeId) return
    setLibraryOpen(true)
  }, [activeId])

  // A three-pane desk needs room for the page, not just three boxes. `wide`
  // still opts in earlier on tablets, but never below the width where the
  // editor toolbar and a 68ch line fit side by side.
  const classicThreePane = width >= (prefs.layout === 'wide' ? 1024 : 1180)
  const classicTwoPane = width >= 760
  /** 3 = docked desk, 2 = index + page, 1 = one pane at a time. */
  const paneMode = classicThreePane ? 3 : classicTwoPane ? 2 : 1

  // Every change of pane mode starts from the layout's own controls. A rail
  // hidden on the docked desk must not keep the narrow drawer inert, and a
  // hidden list would take the only menu button with it; the 2→1 step has the
  // same stale-state risk even though the rail is already a drawer.
  useEffect(() => {
    if (paneMode === 3) {
      setRailOpen(false)
      return
    }
    setRailHidden(false)
    setListHidden(false)
    setFocusMode(false)
  }, [paneMode])

  // A note that closes must not leave the shell without its panels.
  useEffect(() => {
    if (!hasOpenNote) setFocusMode(false)
  }, [hasOpenNote])

  useEffect(() => {
    if (!libraryOpen || !hasOpenNote) return
    const onKey = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        (event.key === 'e' || event.key === 'E')
      ) {
        event.preventDefault()
        setFocusMode((current) => !current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [libraryOpen, hasOpenNote])

  /**
   * Sync feedback earns a toast only at the two moments a glance at the rail
   * would miss: a round that failed, and the recovery after it. The rail line
   * keeps reporting every other state.
   */
  const lastSync = useRef<SyncStatus>(store.status)
  /**
   * A manual round reports through its own promise toast, so the listener must
   * stay quiet until that round lands; otherwise the user is told twice.
   */
  const manualSync = useRef(false)
  const manualSyncTimer = useRef<number | null>(null)

  const startSync = () => {
    manualSync.current = true
    if (manualSyncTimer.current !== null)
      window.clearTimeout(manualSyncTimer.current)
    // A round that ends without a status change (offline, busy) must not keep
    // the listener muted for the rest of the session.
    manualSyncTimer.current = window.setTimeout(() => {
      manualSync.current = false
    }, 8000)
    void syncWithToast(() => store.syncNow())
  }

  useEffect(() => {
    const previous = lastSync.current
    lastSync.current = store.status
    if (store.status === previous) return
    if (manualSync.current) {
      if (
        store.status === 'synced' ||
        store.status === 'error' ||
        store.status === 'offline'
      )
        manualSync.current = false
      return
    }
    if (store.status === 'error') {
      toast.error(
        store.pending
          ? `Eşitlenemedi — ${store.pending} değişiklik sırada`
          : 'Eşitlenemedi — yeniden denenecek',
      )
    } else if (
      store.status === 'synced' &&
      (previous === 'error' || previous === 'offline')
    ) {
      toast.success('Eşitlendi — tüm cihazlarda güncel')
    }
  }, [store.status, store.pending])

  /**
   * Shopping belongs to the phone. Inside the combined APK the bridge swaps the
   * WebView for Korb's own screens; a plain browser has no Korb, so it says so
   * instead of drawing a second, local shopping list in the website.
   */
  const openKorbApp = () => {
    const bridge = window.MurekkepNative
    if (bridge?.openShopping) {
      bridge.openShopping()
      return
    }
    toast('Alışveriş telefonundaki Korb uygulamasında açılır.')
  }

  // Android shows the recognized transcript and asks for confirmation before
  // calling this. Only the two actions that really exist are accepted.
  useEffect(() => {
    const runVoiceCommand = (raw: string): string => {
      try {
        const command = JSON.parse(raw) as {
          action?: unknown
          text?: unknown
          minutes?: unknown
        }
        if (command.action === 'note') {
          const { title, body } = captureParts(
            typeof command.text === 'string' ? command.text : '',
          )
          store.createNote({ title, body })
          return 'ok:note'
        }
        if (command.action === 'timer') {
          const minutes = Number(command.minutes)
          if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 240) {
            selectTimerMinutes(minutes)
          }
          startTimer()
          return 'ok:timer'
        }
        return 'error:unknown'
      } catch {
        return 'error:bad-command'
      }
    }
    window.murekkepVoiceCommand = runVoiceCommand
    return () => {
      if (window.murekkepVoiceCommand === runVoiceCommand) {
        delete window.murekkepVoiceCommand
      }
    }
  }, [store])

  // A conflict copy is created on the server; say so once, so nobody thinks
  // their text vanished.
  useEffect(() => {
    if (!store.conflictNotice) return
    toast(store.conflictNotice)
    store.clearConflictNotice()
  }, [store.conflictNotice])

  const [cardMenu, setCardMenu] = useState<{
    note: Note
    x: number
    y: number
  } | null>(null)
  const [menuView, setMenuView] = useState<'main' | 'folder' | 'tag'>('main')
  const [menuTag, setMenuTag] = useState('')
  const [bookModal, setBookModal] = useState<{
    name: string
    isNew: boolean
  } | null>(null)
  const [bookDraft, setBookDraft] = useState('')
  const [bookConfirm, setBookConfirm] = useState(false)
  const [batchPrint, setBatchPrint] = useState<{
    notes: Note[]
    title: string
  } | null>(null)
  const [newMenu, setNewMenu] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const blockLibrary = useBlocks(user.id)
  const blocks = blockLibrary.blocks
  // Small status line under "Bloklarım". Losing the connection is not a
  // failure: it is reported as an offline note, and only a real sync error is
  // dressed as one.
  const blockStatus = blockLibrary.offline
    ? blockLibrary.lastSyncAt
      ? `Çevrimdışı · son eşitleme ${relative(blockLibrary.lastSyncAt)}`
      : 'Çevrimdışı · bloklar yalnızca bu cihazda'
    : blockLibrary.syncError
      ? `Eşitlenemedi · ${blockLibrary.syncError}${
          blockLibrary.lastSyncAt
            ? ` · son eşitleme ${relative(blockLibrary.lastSyncAt)}`
            : ''
        }`
      : blockLibrary.lastSyncAt
        ? `Son eşitleme ${relative(blockLibrary.lastSyncAt)}`
        : 'Henüz eşitlenmedi'
  const blockStatusTone = blockLibrary.offline
    ? 'is-offline'
    : blockLibrary.syncError
      ? 'is-error'
      : ''
  const [shortcuts, setShortcuts] = useState(false)
  const [globalSearch, setGlobalSearch] = useState(false)
  const [captureStandalone] = useState(
    () => new URLSearchParams(window.location.search).get('capture') === '1',
  )
  /** The Windows shell opens its desktop sticky note with ?sticky=1. */
  const [stickyStandalone] = useState(
    () => new URLSearchParams(window.location.search).get('sticky') === '1',
  )
  /** The Windows shell's desktop notes board opens with ?widget=1. */
  const [widgetStandalone] = useState(
    () => new URLSearchParams(window.location.search).get('widget') === '1',
  )
  // The shell decides the board's layer; older shells only float.
  const [widgetMode, setWidgetMode] = useState<WidgetMode>(
    desktop?.getWidgetMode ? 'desktop' : 'top',
  )
  const [capture, setCapture] = useState<{ text: string } | null>(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('capture') === '1'
      ? { text: params.get('text') ?? '' }
      : null
  })

  // The capture parameters are consumed once; a reload starts normally.
  useEffect(() => {
    if (!captureStandalone) return
    const url = new URL(window.location.href)
    url.searchParams.delete('capture')
    url.searchParams.delete('text')
    window.history.replaceState(null, '', url)
  }, [captureStandalone])

  // Android's narrow bridge hands over a share intent once the authenticated
  // workspace is ready. The URL query stays as the fallback for older shells.
  useEffect(() => {
    const shared = takeSharedText()
    if (shared) setCapture({ text: shared.text })
  }, [])

  // The desktop notes window is transparent so the cards sit on the wallpaper.
  useEffect(() => {
    if (!widgetStandalone) return
    document.documentElement.classList.add('is-widget')
    document.body.classList.add('is-widget')
    return () => {
      document.documentElement.classList.remove('is-widget')
      document.body.classList.remove('is-widget')
    }
  }, [widgetStandalone])
  // “desktop” sits under other windows, “top” floats above them. The tray can
  // switch it too, so the board follows the shell instead of guessing.
  useEffect(() => {
    if (!widgetStandalone || !desktop) return
    let alive = true
    const asked = desktop.getWidgetMode?.()
    if (asked) {
      void asked
        .then((mode) => {
          if (alive && (mode === 'desktop' || mode === 'top')) setWidgetMode(mode)
        })
        .catch(() => {
          // Keep the current mode when the shell cannot answer.
        })
    }
    const off = desktop.onWidgetMode?.((mode) => {
      if (mode === 'desktop' || mode === 'top') setWidgetMode(mode)
    })
    return () => {
      alive = false
      try {
        off?.()
      } catch {
        // An older shell keeps the listener until the window closes.
      }
    }
  }, [widgetStandalone])
  const [findSeed, setFindSeed] = useState<{
    noteId: string
    query: string
  } | null>(null)

  /**
   * The phone's back gesture must step out of the current layer — panel, menu,
   * open note — instead of closing the whole app from the note editor.
   */
  useEffect(() => {
    window.murekkepBack = () => {
      // HUD icindeki hava durumu penceresi de kendi katmani.
      if (hudWeatherOpen) {
        setHudWeatherOpen(false)
        return true
      }
      // HUD takvimi notlar arayuzunun ustunde tam ekran bir katman.
      if (hudCalendarOpen) {
        setHudCalendarOpen(false)
        return true
      }
      // HUD'un kendi popover'lari: widget secici ve hesap menusu.
      if (hudPickerOpen) {
        setHudPickerOpen(false)
        return true
      }
      if (hudAccountOpen) {
        setHudAccountOpen(false)
        return true
      }
      if (commandOpen) {
        setCommandOpen(false)
        return true
      }
      if (vaultOpen) {
        setVaultOpen(false)
        return true
      }
      if (askOpen) {
        setAskOpen(false)
        return true
      }
      if (globalSearch) {
        setGlobalSearch(false)
        return true
      }
      if (settings) {
        setSettings(false)
        return true
      }
      if (shortcuts) {
        setShortcuts(false)
        return true
      }
      if (syncInfo) {
        setSyncInfo(false)
        return true
      }
      if (batchPrint) {
        setBatchPrint(null)
        return true
      }
      if (bookModal) {
        setBookModal(null)
        return true
      }
      if (galleryOpen) {
        setGalleryOpen(false)
        return true
      }
      if (newMenu) {
        setNewMenu(false)
        return true
      }
      // A note opened from the notes page goes back to that page first.
      if (activeId) {
        setActiveId(null)
        return true
      }
      if (libraryOpen) {
        setLibraryOpen(false)
        return true
      }
      return false
    }
    return () => {
      delete window.murekkepBack
    }
  }, [
    commandOpen,
    vaultOpen,
    askOpen,
    globalSearch,
    settings,
    shortcuts,
          syncInfo,
      batchPrint,
      bookModal,
      newMenu,
      galleryOpen,
    libraryOpen,
    activeId,
    hudCalendarOpen,
    hudWeatherOpen,
    hudPickerOpen,
    hudAccountOpen,
  ])

  const backClosesLayer = Boolean(
    hudPickerOpen ||
    hudAccountOpen ||
    hudWeatherOpen ||
    hudCalendarOpen ||
    commandOpen ||
      vaultOpen ||
      askOpen ||
      globalSearch ||
      settings ||
      shortcuts ||
      syncInfo ||
      batchPrint ||
      bookModal ||
      newMenu ||
      galleryOpen ||
      libraryOpen ||
      activeId,
  )

  // The Android shell keeps its own copy of this flag, so the back key never
  // waits for (or loses) the JavaScript answer while a note is open.
  useEffect(() => {
    window.MurekkepNative?.setBackAvailable?.(backClosesLayer)
  }, [backClosesLayer])

  useEffect(
    () => () => window.MurekkepNative?.setBackAvailable?.(false),
    [],
  )

  const layerDepth = Number(backClosesLayer)

  // Browsers and installed PWAs report the hardware back gesture as popstate.
  // While a layer is open we keep one spare history entry on top, so the first
  // press closes that layer instead of leaving the app. Closing the layer on
  // screen removes the spare entry again, so a press at the list is never
  // swallowed and still leaves the PWA as usual.
  const guardEntry = useRef(false)
  const quietPop = useRef(false)

  useEffect(() => {
    // The Android shell asks murekkepBack directly and never pops history.
    if (window.MurekkepNative) return
    const onPop = () => {
      if (quietPop.current) {
        quietPop.current = false
        return
      }
      if (!guardEntry.current) return
      guardEntry.current = false
      window.murekkepBack?.()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (guardEntry.current) {
        guardEntry.current = false
        if (window.history.state?.murekkepLayer) window.history.back()
      }
    }
  }, [])

  useEffect(() => {
    if (window.MurekkepNative) return
    if (layerDepth > 0 && !guardEntry.current) {
      window.history.pushState({ murekkepLayer: true }, '')
      // Browsers may ignore an early push before any user gesture; only treat
      // the guard as real when the entry actually landed on top.
      guardEntry.current = Boolean(window.history.state?.murekkepLayer)
    } else if (layerDepth === 0 && guardEntry.current) {
      guardEntry.current = false
      if (window.history.state?.murekkepLayer) {
        quietPop.current = true
        window.history.back()
      }
    }
  }, [layerDepth])

  const pressTimer = useRef<number | null>(null)
  const suppressClick = useRef(0)

  const closeCardMenu = () => {
    setCardMenu(null)
    setMenuView('main')
    setMenuTag('')
  }

  const openCardMenu = (note: Note, x: number, y: number) => {
    suppressClick.current = Date.now()
    setMenuView('main')
    setMenuTag('')
    setCardMenu({
      note,
      x: Math.max(8, Math.min(x, window.innerWidth - 230)),
      y: Math.max(8, Math.min(y, window.innerHeight - 300)),
    })
  }

  const cancelPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  const startPress = (
    note: Note,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (event.pointerType === 'mouse') return
    const { clientX, clientY } = event
    cancelPress()
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null
      openCardMenu(note, clientX, clientY)
    }, 450)
  }

  useEffect(() => {
    if (!cardMenu) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCardMenu(null)
    }
    const onResize = () => setCardMenu(null)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [cardMenu])

  const moveToFolder = (name: string) => {
    if (!cardMenu) return
    store.updateNote(cardMenu.note.id, { folder: name })
    toast(name ? `“${name}” defterine taşındı` : 'Defterden çıkarıldı')
    closeCardMenu()
  }

  const toggleTag = (tag: string) => {
    if (!cardMenu) return
    const note = store.notes[cardMenu.note.id] ?? cardMenu.note
    const has = note.tags.includes(tag)
    store.updateNote(note.id, {
      tags: has
        ? note.tags.filter((item) => item !== tag)
        : [...note.tags, tag].slice(0, 24),
    })
    setMenuTag('')
    toast(has ? `#${tag} kaldırıldı` : `#${tag} eklendi`)
  }

  const addMenuTag = () => {
    if (!cardMenu) return
    const tag = menuTag.trim().replace(/^#+/, '').slice(0, 40)
    if (!tag) return
    const note = store.notes[cardMenu.note.id] ?? cardMenu.note
    if (note.tags.includes(tag)) {
      setMenuTag('')
      toast('Bu etiket zaten var')
      return
    }
    toggleTag(tag)
  }

  const all = useMemo(() => Object.values(store.notes), [store.notes])

  // The notification payload carries only the note id; select it once the
  // shell has handed it over, then drop the parameter so a reload is normal.
  useEffect(() => {
    if (!pendingOpen) return
    setFilter('all')
    setActiveId(pendingOpen)
    if (!store.notes[pendingOpen]) void store.loadNote(pendingOpen)
    const url = new URL(window.location.href)
    url.searchParams.delete('open')
    window.history.replaceState(null, '', url)
    // Only the id from this launch matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpen])

  // Keep native alarms in step with the local reminder list. The helper skips
  // unchanged payloads, so typing in a note does not touch scheduled alarms.
  useEffect(() => {
    syncNativeReminders(all)
  }, [all])

  // Typing stays instant while the fuzzy scan of every note runs behind it.
  const deferredQuery = useDeferredValue(query)
  const searchResults = useMemo(() => {
    const map = new Map<string, NoteSearchResult>()
    const needle = deferredQuery.trim()
    if (!needle) return map
    for (const note of all) {
      const result = searchNote(note, needle, prefs.searchLetters)
      if (result) map.set(note.id, result)
    }
    return map
  }, [all, deferredQuery, prefs.searchLetters])

  const counts = useMemo(() => {
    const result = { all: 0, tasks: 0, pinned: 0, archive: 0, trash: 0 }
    for (const note of all) {
      if (note.deleted) {
        result.trash += 1
        continue
      }
      result.all += 1
      result.tasks += countOpenTasks(note)
      if (note.pinned) result.pinned += 1
      if (note.archived) result.archive += 1
    }
    return result
  }, [all])

  const notebooks = useMemo(() => {
    const map = new Map<string, number>()
    // Empty notebooks come from their own synced records; folders still only
    // known from notes (older data, editor's free-text field) are kept too.
    for (const book of Object.values(store.notebooks)) {
      if (book.deleted) continue
      map.set(book.name, 0)
    }
    for (const note of all) {
      if (note.deleted || !note.folder) continue
      map.set(note.folder, (map.get(note.folder) ?? 0) + 1)
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'tr'))
  }, [all, store.notebooks])

  const stats = useMemo(() => {
    let words = 0
    let ink = 0
    let pinned = 0
    const tagSet = new Set<string>()
    let live = 0
    for (const note of all) {
      if (note.deleted) continue
      live += 1
      if (note.body.trim()) words += note.body.trim().split(/\s+/).length
      ink += note.ink.length
      if (note.pinned) pinned += 1
      for (const tag of note.tags) tagSet.add(tag)
    }
    return {
      notes: live,
      notebooks: notebooks.length,
      tags: tagSet.size,
      words,
      ink,
      pinned,
    }
  }, [all, notebooks])

  const tags = useMemo(() => {
    const map = new Map<string, number>()
    for (const note of all) {
      if (note.deleted) continue
      for (const tag of note.tags) map.set(tag, (map.get(tag) ?? 0) + 1)
    }
    return [...map.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'),
    )
  }, [all])

  const visible = useMemo(() => {
    const list = all
      .filter((note) => {
        if (filter === 'trash') return note.deleted
        if (note.deleted) return false
        if (filter === 'archive') return note.archived
        if (note.pinned) {
          if (filter === 'pinned') return !note.archived
        }
        if (filter === 'pinned') return false
        if (filter.startsWith('tag:'))
          return !note.archived && note.tags.includes(filter.slice(4))
        if (filter.startsWith('folder:'))
          return !note.archived && note.folder === filter.slice(7)
        return !note.archived
      })
      .filter(
        (note) => !deferredQuery.trim() || searchResults.has(note.id),
      )
    return list.sort((a, b) => {
      if (sort === 'title')
        return (a.title || 'Başlıksız').localeCompare(b.title || 'Başlıksız', 'tr')
      if (sort === 'created') return b.createdAt - a.createdAt
      return (
        Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
      )
    })
  }, [all, filter, deferredQuery, searchResults, sort])

  const groups = useMemo(() => {
    const map = new Map<string, Note[]>()
    for (const note of visible) {
      const label = groupLabel(note.updatedAt)
      const bucket = map.get(label)
      if (bucket) bucket.push(note)
      else map.set(label, [note])
    }
    return [...map.entries()]
  }, [visible])

  const selection = useMemo(
    () => all.filter((note) => selected.has(note.id)),
    [all, selected],
  )

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
    setBulkTag('')
  }

  const startSelecting = () => {
    setSelecting(true)
    setSelected(new Set())
    setCardMenu(null)
  }

  const bulkMove = (folder: string) => {
    const count = selection.length
    for (const note of selection) store.updateNote(note.id, { folder })
    toast(
      folder
        ? `${count} not “${folder}” defterine taşındı`
        : `${count} not defterden çıkarıldı`,
    )
    stopSelecting()
  }

  const bulkArchive = () => {
    const count = selection.length
    for (const note of selection) store.updateNote(note.id, { archived: true })
    toast(`${count} not arşivlendi`)
    stopSelecting()
  }

  const bulkTrash = () => {
    const count = selection.length
    for (const note of selection) {
      store.updateNote(note.id, { deleted: true, pinned: false })
    }
    if (activeId && selected.has(activeId)) setActiveId(null)
    toast(`${count} not çöpe taşındı`)
    stopSelecting()
  }

  const bulkRestore = () => {
    const count = selection.length
    for (const note of selection) store.updateNote(note.id, { deleted: false })
    toast(`${count} not geri yüklendi`)
    stopSelecting()
  }

  const bulkPurge = () => {
    const count = selection.length
    for (const note of selection) store.purgeNote(note.id)
    if (activeId && selected.has(activeId)) setActiveId(null)
    toast(`${count} not kalıcı olarak silindi`)
    stopSelecting()
  }

  const bulkAddTag = (event: React.FormEvent) => {
    event.preventDefault()
    const tag = bulkTag.trim().replace(/^#+/, '').slice(0, 40)
    if (!tag) return
    let changed = 0
    for (const note of selection) {
      if (note.tags.includes(tag)) continue
      store.updateNote(note.id, { tags: [...note.tags, tag].slice(0, 24) })
      changed += 1
    }
    setBulkTag('')
    toast(
      changed ? `#${tag} ${changed} nota eklendi` : `Seçili notlarda #${tag} zaten var`,
    )
  }

  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    try {
      if (activeId)
        window.localStorage.setItem(`murekkep.last.${user.id}`, activeId)
      else window.localStorage.removeItem(`murekkep.last.${user.id}`)
    } catch {
      // Remembering the open note is a convenience only.
    }
  }, [activeId, user.id])

  useEffect(() => {
    document.title = libraryOpen
      ? activeNote
        ? `${activeNote.title.trim() || 'Başlıksız not'} — Mürekkep`
        : 'Mürekkep — Editoryal Defter'
      : activeNote
        ? `${activeNote.title.trim() || 'Başlıksız not'} — Jarvis`
        : 'Jarvis — Notlar'
  }, [activeNote, libraryOpen])

  const startNote = (folder?: string) => {
    const target =
      folder ??
      (filter.startsWith('folder:') ? filter.slice(7) : '')
    const note = store.createNote({ folder: target })
    setNewMenu(false)
    setActiveId(note.id)
    setFilter('all')
    setQuery('')
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (event.shiftKey && event.code === 'Space') {
        // Ctrl/⌘+Shift+N belongs to the browser on the web; this opens the
        // same panel without colliding with private-window shortcuts.
        event.preventDefault()
        setCapture((current) => current ?? { text: '' })
      } else if (key === 'n') {
        event.preventDefault()
        if (event.shiftKey) setCapture((current) => current ?? { text: '' })
        else startNote()
      } else if (key === 'k' && !event.shiftKey) {
        event.preventDefault()
        setCommandOpen((open) => !open)
      } else if (key === 'f') {
        event.preventDefault()
        if (event.shiftKey) {
          setGlobalSearch(true)
        } else {
          searchRef.current?.focus()
          searchRef.current?.select()
        }
      }
    }
        window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [startNote])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey)
        return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]'))
        return
      event.preventDefault()
      setShortcuts(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!newMenu) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNewMenu(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [newMenu])

  // Trash keeps notes for a month, then drops them without user effort.
  useEffect(() => {
    const cutoff = Date.now() - 30 * 86_400_000
    for (const note of Object.values(store.notes)) {
      if (note.deleted && note.updatedAt < cutoff) store.purgeNote(note.id)
    }
    // Runs once per session against the notes already cached on this device.
  }, [])

  // The desktop shell opens this panel from its global shortcut and tray.
  useEffect(() => {
    const onCapture = () => setCapture((current) => current ?? { text: '' })
    window.addEventListener('murekkep:capture', onCapture)
    return () => window.removeEventListener('murekkep:capture', onCapture)
  }, [])

  const saveCapture = (draft: CaptureDraft) => {
    const { title, body } = captureParts(draft.text)
    const tag = draft.tag.trim().replace(/^#+/, '').slice(0, 40)
    store.createNote({
      title,
      body,
      folder: draft.folder,
      tags: tag ? [tag] : [],
    })
    setCapture(null)
    toast('Hızlı not kaydedildi')
  }

  const saveSticky = (text: string) => {
    const { title, body } = captureParts(text)
    store.createNote({ title, body })
    toast('Yapışkan not kaydedildi')
  }

  const addHudTask = (text: string) => {
    const clean = text.trim().slice(0, 160)
    if (!clean) return
    const existing = all.find(
      (item) =>
        !item.deleted &&
        item.title.trim().toLocaleLowerCase('tr-TR') === 'görevler',
    )
    if (existing) {
      const base = existing.body.replace(/\s+$/, '')
      store.updateNote(existing.id, {
        body: `${base}${base ? '\n' : ''}- [ ] ${clean}`,
      })
      return
    }
    store.createNote({
      title: 'Görevler',
      body: `- [ ] ${clean}`,
    })
  }

  /** The exit list is a real note, so it syncs and opens in the normal editor. */
  const saveExitBody = (body: string) => {
    const note = findExitNote(all)
    if (note) {
      store.updateNote(note.id, {
        body,
        tags: note.tags.includes(EXIT_TAG)
          ? note.tags
          : [...note.tags, EXIT_TAG],
      })
      return
    }
    if (!body.trim()) return
    store.createNote({
      title: EXIT_TITLE,
      body,
      tags: [EXIT_TAG],
      template: 'checklist',
    })
  }

  /**
   * A browser has no Korb, so a desktop shopping capture must not vanish: the
   * product goes into the synced "Alışveriş" checklist note, and the toast
   * names the phone as the place to add it to Korb.
   */
  const saveShoppingNote = (name: string) => {
    const title = 'Alışveriş'
    const line = `- ${name}`
    const existing = all.find(
      (item) => !item.deleted && fold(item.title.trim()) === fold(title),
    )
    if (existing) {
      const body = existing.body.trim()
      store.updateNote(existing.id, { body: body ? `${body}\n${line}` : line })
    } else {
      store.createNote({ title, body: line, template: 'checklist' })
    }
    toast(`“${name}” Alışveriş notuna eklendi · telefonda Korb’a ekle`)
  }

  const saveHudCapture = (
    target: 'note' | 'task' | 'shopping',
    text: string,
  ) => {
    if (target === 'shopping') {
      const clean = text.replace(/\s+/g, ' ').trim().slice(0, 120)
      if (!clean) return
      const bridge = window.MurekkepNative
      if (!bridge || !bridge.addShoppingItem) {
        saveShoppingNote(clean)
        return
      }
      try {
        const result = bridge.addShoppingItem(clean)
        if (typeof result === 'string' && result.startsWith('ok')) {
          toast(`“${clean}” alışveriş listesine eklendi`)
        } else {
          toast('Alışveriş listesine eklenemedi. Lütfen tekrar dene.')
        }
      } catch {
        toast('Alışveriş listesine eklenemedi. Lütfen tekrar dene.')
      }
      return
    }
    if (target === 'task') {
      addHudTask(text)
      toast('Görevler notuna eklendi')
      return
    }
    const { title, body } = captureParts(text)
    store.createNote({ title, body })
    toast('Hızlı not kaydedildi')
  }

  // The desktop board is a second window; notes open in the main one.
  const openWidgetNote = (id: string) => {
    if (desktop) desktop.openNote?.(id)
    else
      window.open(
        `${window.location.origin}/?open=${encodeURIComponent(id)}`,
        '_blank',
        'noopener',
      )
  }

  const composeFromWidget = () => {
    if (desktop) desktop.openCapture?.()
    else window.open(`${window.location.origin}/?capture=1`, '_blank', 'noopener')
  }

  const pinWidget = (mode: WidgetMode) => {
    setWidgetMode(mode)
    desktop?.setWidgetMode?.(mode)
  }

  const startTemplate = (template: NoteTemplate) => {
    const target = filter.startsWith('folder:') ? filter.slice(7) : ''
    const note = store.createNote({ folder: target, ...template.build() })
    setNewMenu(false)
    setActiveId(note.id)
    setQuery('')
    setFilter('all')
  }

  /** The gallery's "start blank" button: pattern and tint chosen up front. */
  const startGalleryNote = (template: PageTemplate, pageColor: PageColor) => {
    const target = filter.startsWith('folder:') ? filter.slice(7) : ''
    const note = store.createNote({ folder: target, template, pageColor })
    setGalleryOpen(false)
    setActiveId(note.id)
    setQuery('')
    setFilter('all')
  }

  /** A starter card in the gallery opens the same note its menu entry would. */
  const startGalleryStarter = (id: string) => {
    const template = NOTE_TEMPLATES.find((item) => item.id === id)
    if (!template) return
    setGalleryOpen(false)
    startTemplate(template)
  }

  const startBlock = (block: SavedBlock) => {
    const target = filter.startsWith('folder:') ? filter.slice(7) : ''
    const { title, body } = blockNoteParts(block.text)
    const note = store.createNote({ folder: target, title, body })
    setNewMenu(false)
    setActiveId(note.id)
    setQuery('')
    setFilter('all')
  }

  const rememberBlock = (text: string) => {
    const result = blockLibrary.saveBlock(text)
    if (!result.block) {
      toast('Blok için önce notta bir metin seç.')
      return
    }
    toast(
      result.duplicate
        ? 'Bu blok zaten kayıtlı; başa alındı'
        : `Blok kaydedildi: ${result.block.name}`,
    )
  }

  const forgetBlock = (block: SavedBlock) => {
    blockLibrary.removeBlock(block.id)
    toast('Blok silindi')
  }

  const importMarkdown = async (files?: FileList) => {
    const list = files ? [...files] : []
    if (!list.length) return
    let added = 0
    let skipped = 0
    for (const file of list.slice(0, 50)) {
      if (file.size > 2_000_000) {
        skipped += 1
        continue
      }
      try {
        const raw = await file.text()
        if (!raw.trim()) {
          skipped += 1
          continue
        }
        const heading = /^#\s+(.+)\r?\n?/.exec(raw)
        const fallback = file.name.replace(/\.(md|markdown|txt)$/i, '').trim()
        const title = (heading?.[1]?.trim() || fallback || 'İçe aktarılan not').slice(
          0,
          300,
        )
        const body = (heading ? raw.slice(heading[0].length) : raw).slice(
          0,
          100_000,
        )
        store.createNote({
          title,
          body,
          folder: filter.startsWith('folder:') ? filter.slice(7) : '',
        })
        added += 1
      } catch {
        skipped += 1
      }
    }
    toast(
      added
        ? `${added} Markdown notu içe aktarıldı${skipped ? `, ${skipped} dosya atlandı` : ''}`
        : 'İçe aktarılacak Markdown bulunamadı',
    )
  }

  /**
   * Google Takeout → Keep: notes, lists, labels, archive/trash and files. The
   * export may be a single .zip, a .tgz, or several parts; every selected file
   * is read in turn so nothing is left behind.
   */
  const importKeep = async (input?: File | File[]) => {
    const parts = (Array.isArray(input) ? input : input ? [input] : []).filter(
      (file) => file.size > 0,
    )
    if (!parts.length) return
    setKeepBusy(true)
    let added = 0
    let skipped = 0
    let files = 0
    let skippedFiles = 0
    const problems: string[] = []
    try {
      for (const part of parts) {
        try {
          setKeepProgress(
            `Arşiv okunuyor (${Math.max(1, Math.round(part.size / (1024 * 1024)))} MB)…`,
          )
          const archive = parseKeepArchive(
            new Uint8Array(await part.arrayBuffer()),
            (state) => {
              if (state.stage === 'notes')
                setKeepProgress(`Notlar okunuyor ${state.done}/${state.total}`)
              else if (state.stage === 'files')
                setKeepProgress(`Ekler açılıyor ${state.done}/${state.total}`)
            },
          )
          if (!archive.notes.length) {
            problems.push(`${part.name}: içinde Google Keep notu yok`)
            continue
          }
          skippedFiles += archive.skippedFiles
          store.createNotebook('Google Keep')
          const seen = new Set(
            Object.values(store.notes).map(
              (note) => `${note.title.trim()}\u0000${note.createdAt}`,
            ),
          )
          for (const [index, item] of archive.notes.entries()) {
            const key = `${item.title.trim()}\u0000${item.createdAt}`
            if (seen.has(key)) {
              skipped += 1
              continue
            }
            seen.add(key)
            const note = store.createNote({
              title: item.title,
              body: item.body,
              tags: item.tags,
              folder: 'Google Keep',
              color: item.color,
              pinned: item.pinned,
              archived: item.archived,
              deleted: item.trashed,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              rev: 1,
            })
            added += 1

            const extras: string[] = []
            if (!item.trashed) {
              for (const attachment of item.attachments) {
                try {
                  const prepared = await optimizeImage(attachment.file)
                  const data = await api<{ attachment: { id: string } }>(
                    `/api/attachments/${encodeURIComponent(note.id)}`,
                    {
                      method: 'POST',
                      headers: {
                        'Content-Type':
                          prepared.file.type ||
                          attachment.mime ||
                          'application/octet-stream',
                        'X-File-Name': encodeURIComponent(prepared.file.name),
                      },
                      body: prepared.file,
                    },
                  )
                  const src = `/api/files/${encodeURIComponent(data.attachment.id)}`
                  extras.push(
                    attachment.mime.startsWith('image/')
                      ? `![](${src})`
                      : `[${attachment.name}](${src})`,
                  )
                  files += 1
                } catch {
                  // One unreadable attachment must not stop the whole import.
                }
              }
            }
            if (extras.length)
              store.updateNote(note.id, {
                body: [item.body, ...extras].filter(Boolean).join('\n\n'),
              })

            // Keep the tab responsive while hundreds of notes enter the queue.
            if (index > 0 && index % 20 === 0)
              await new Promise((resolve) => window.setTimeout(resolve, 0))
          }
        } catch (cause) {
          problems.push(
            `${part.name}: ${
              cause instanceof Error ? cause.message : 'arşiv okunamadı'
            }`,
          )
        }
      }
      if (!added && problems.length) {
        toast(problems.slice(0, 2).join(' · '))
        return
      }
      toast(
        `${added} Google Keep notu aktarıldı${
          skipped ? `, ${skipped} zaten vardı` : ''
        }${files ? `, ${files} ek` : ''}${
          skippedFiles ? `, ${skippedFiles} ek alınamadı` : ''
        }${problems.length ? `, ${problems.length} dosya atlandı` : ''}`,
      )
    } finally {
      setKeepBusy(false)
      setKeepProgress('')
    }
  }

  const backupAll = () => {
    downloadJson(stampFilename('murekkep-yedek', 'json'), {
      app: 'murekkep',
      version: 1,
      exportedAt: new Date().toISOString(),
      notes: Object.values(store.notes),
      notebooks: Object.values(store.notebooks),
    })
    toast('Yedek indirildi')
  }

  /**
   * A backup from the local install is just a JSON file: read it, put every
   * record into this account's queue, then push it right away so the count in
   * the toast matches what the server actually has.
   */
  const restoreBackup = async (file?: File) => {
    if (!file) return
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text())
    } catch {
      toast('Yedek dosyası okunamadı — geçerli bir .json değil')
      return
    }
    // Both this app's export and a bare array of notes are accepted.
    const data = (
      Array.isArray(parsed) ? { notes: parsed } : parsed
    ) as { notes?: unknown; notebooks?: unknown } | null
    if (!data || typeof data !== 'object') {
      toast('Bu dosya bir Jarvis yedeği değil')
      return
    }
    const notes = Array.isArray(data.notes) ? data.notes : []
    const books = Array.isArray(data.notebooks) ? data.notebooks : []
    if (!notes.length && !books.length) {
      toast('Yedekte not bulunamadı')
      return
    }
    const result = store.importData(notes, books)
    if (!result.added) {
      toast(
        result.invalid
          ? `Yedekteki ${result.invalid} kayıt okunamadı; aktarılacak yeni kayıt yok`
          : 'Yedekteki her şey zaten güncel',
      )
      return
    }
    const detail: string[] = []
    if (result.trashed) detail.push(`${result.trashed} tanesi çöpte`)
    if (result.archived) detail.push(`${result.archived} tanesi arşivde`)
    if (result.invalid) detail.push(`${result.invalid} kayıt okunamadı`)
    const suffix = detail.length ? ` (${detail.join(', ')})` : ''
    toast(`${result.added} kayıt geri yüklendi${suffix}; hesaba gönderiliyor…`)
    const synced = await store.syncNow()
    toast(
      synced.ok && synced.pending === 0
        ? `${result.added} kayıt hesabına işlendi`
        : 'Kayıtlar bu cihazda; eşitleme sürüyor — Senkronizasyon panelinden izleyebilirsin',
    )
  }

  /** Pulls the pre-Supabase D1 notes into this account, once. */
  const importLegacy = async () => {
    if (legacyBusy) return
    setLegacyBusy(true)
    try {
      const data = await api<LegacyExport>('/api/legacy/export')
      if (!data.notes.length && !data.notebooks.length) {
        toast(
          data.tables.length
            ? `Eski veritabanında not bulunamadı (${data.tables.length} tablo tarandı)`
            : 'Eski veritabanı boş görünüyor',
        )
        return
      }
      const result = store.importData(data.notes, data.notebooks)
      if (!result.added) {
        toast('Eski sürümdeki kayıtlar zaten hesabında')
        return
      }
      toast(`${result.added} eski kayıt bulundu; hesaba gönderiliyor…`)
      const synced = await store.syncNow()
      toast(
        synced.ok && synced.pending === 0
          ? `${result.added} eski kayıt hesabına işlendi`
          : 'Eski kayıtlar bu cihazda; eşitleme sürüyor',
      )
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'Eski notlar okunamadı')
    } finally {
      setLegacyBusy(false)
    }
  }

  const exportAllMarkdown = () => {
    const live = all
      .filter((note) => !note.deleted)
      .sort(
        (a, b) =>
          a.folder.localeCompare(b.folder, 'tr') || b.updatedAt - a.updatedAt,
      )
    if (!live.length) {
      toast('Dışa aktarılacak not yok')
      return
    }
    const groups = new Map<string, Note[]>()
    for (const note of live) {
      const key = note.folder || 'Defter dışı'
      const bucket = groups.get(key)
      if (bucket) bucket.push(note)
      else groups.set(key, [note])
    }
    let out = '# Mürekkep notları\n\n'
    for (const [folder, notes] of groups) {
      out += `## ${folder}\n\n`
      for (const note of notes) out += `${noteToMarkdown(note)}\n\n---\n\n`
    }
    downloadText(
      stampFilename('murekkep-notlar', 'md'),
      `${out.trimEnd()}\n`,
    )
    toast(`${live.length} not Markdown olarak indirildi`)
  }

  const openNewNotebook = () => {
    setBookDraft('')
    setBookConfirm(false)
    setBookModal({ name: '', isNew: true })
  }

  const openNotebook = (name: string) => {
    setBookDraft(name)
    setBookConfirm(false)
    setBookModal({ name, isNew: false })
  }

  const saveNotebook = (event: React.FormEvent) => {
    event.preventDefault()
    if (!bookModal) return
    const name = bookDraft.trim().replace(/\s+/g, ' ').slice(0, 60)
    if (!name) return
    if (bookModal.isNew) {
      store.createNotebook(name)
      toast(`“${name}” defteri oluşturuldu`)
    } else if (name !== bookModal.name) {
      if (!store.renameNotebook(bookModal.name, name)) {
        toast('Bu adda bir defter zaten var')
        return
      }
      if (filter === `folder:${bookModal.name}`) setFilter(`folder:${name}`)
      toast(`Defter “${name}” olarak adlandırıldı`)
    }
    setBookModal(null)
  }

  const removeNotebook = () => {
    if (!bookModal) return
    store.deleteNotebook(bookModal.name)
    if (filter === `folder:${bookModal.name}`) setFilter('all')
    toast(`“${bookModal.name}” silindi, notları Tüm notlar'da duruyor`)
    setBookModal(null)
  }

  const filterLabel =
    filter === 'trash'
      ? 'Çöp kutusu'
      : filter === 'archive'
        ? 'Arşiv'
        : filter === 'tasks'
          ? 'Yapılacaklar'
          : filter === 'pinned'
            ? 'Sabitlenenler'
            : filter.startsWith('tag:')
            ? `#${filter.slice(4)}`
            : filter.startsWith('folder:')
              ? filter.slice(7)
              : 'Tüm notlar'

  const library = (next: Filter) => {
    setFilter(next)
    setQuery('')
    setFindSeed(null)
    setActiveId(null)
    setLibraryOpen(true)
  }

  const commands: Command[] = [
    {
      id: 'new-note',
      label: 'Yeni not',
      hint: 'Boş bir not aç',
      shortcut: 'Ctrl N',
      run: startNote,
    },
    {
      id: 'capture',
      label: 'Hızlı yakala',
      hint: 'Düşünceyi hemen kaydet',
      shortcut: 'Ctrl ⇧ Space',
      run: () => setCapture((current) => current ?? { text: '' }),
    },
    {
      id: 'ask',
      label: 'Notlarımda sor',
      hint: 'Kendi notlarından kaynaklı cevap al',
      run: () => setAskOpen(true),
    },
    {
      id: 'vault',
      label: 'Kilitli notlar',
      hint: 'Uçtan uca şifreli kasa',
      run: () => setVaultOpen(true),
    },
    {
      id: 'search',
      label: 'Tüm notlarda ara',
      hint: 'Başlık, metin ve etiketlerde ara',
      shortcut: 'Ctrl ⇧ F',
      run: () => setGlobalSearch(true),
    },
    {
      id: 'tasks',
      label: 'Yapılacaklar',
      hint: 'Açık görevleri göster',
      run: () => library('tasks'),
    },
    {
      id: 'all',
      label: 'Tüm notlar',
      hint: 'Kitaplığa dön',
      run: () => library('all'),
    },
    {
      id: 'archive',
      label: 'Arşiv',
      hint: 'Arşivlenen notlar',
      run: () => library('archive'),
    },
    {
      id: 'trash',
      label: 'Çöp kutusu',
      hint: 'Silinen notlar',
      run: () => library('trash'),
    },
    {
      id: 'new-notebook',
      label: 'Yeni defter',
      hint: 'Notları bir defterde topla',
      run: openNewNotebook,
    },
    {
      id: 'export',
      label: 'Markdown olarak indir',
      hint: 'Tüm notları tek .md dosyasına aktar',
      run: exportAllMarkdown,
    },
    {
      id: 'settings',
      label: 'Ayarlar',
      hint: 'Görünüm, AI, yedekleme ve depolama',
      run: () => setSettings(true),
    },
    {
      id: 'sync',
      label: 'Eşitleme durumu',
      hint: 'Bekleyen değişiklikleri ve bağlantıyı gör',
      run: () => setSyncInfo(true),
    },
    {
      id: 'hud-calendar',
      label: 'Takvimi aç',
      hint: 'Kokpitteki ay görünümünü aç',
      run: () => {
        goHome()
        setHudCalendarOpen(true)
      },
    },
    {
      id: 'theme',
      label: 'Tema değiştir',
      hint: 'Sıradaki renk paletine geç',
      run: () => {
        const index = THEMES.findIndex((item) => item.id === prefs.theme)
        const next = THEMES[(index + 1) % THEMES.length]
        setPrefs({ theme: next.id })
        toast(`Tema: ${next.name}`)
      },
    },
    {
      id: 'finance',
      label: 'Finans',
      hint: 'Kurlar ve döviz hesap makinesi',
      run: () => {
        goHome()
        setFinanceOpen(true)
      },
    },
    {
      id: 'korb',
      label: 'Korb alışveriş',
      hint: 'Telefondaki Korb uygulamasında aç',
      run: openKorbApp,
    },
    {
      id: 'shortcuts',
      label: 'Klavye kısayolları',
      hint: 'Tüm kısayolları listele',
      shortcut: '?',
      run: () => setShortcuts(true),
    },
  ]

  /** Pins only existing palette ids; unknown/stale ids are dropped on edit. */
  const togglePinnedCommand = (id: string) => {
    const known = new Set(commands.map((command) => command.id))
    if (!known.has(id)) return
    const current = (Array.isArray(prefs.pinnedCommands)
      ? prefs.pinnedCommands
      : []
    ).filter((commandId) => known.has(commandId))
    const next = current.includes(id)
      ? current.filter((commandId) => commandId !== id)
      : [...current, id]
    setPrefs({ pinnedCommands: next })
  }

  const offline = store.status === 'offline'
  // A queued change is unsynced whether the network is down or the server
  // refused the write; the bar has to stay reachable in both cases.
  const unsynced = offline || store.status === 'error'

  const goHome = () => {
    // The notes-only app has no HUD to go back to: the list is home.
    if (NOTES_ONLY_APP) return openNotes()
    setFindSeed(null)
    setActiveId(null)
    setLibraryOpen(false)
    setFinanceOpen(false)
    setRailOpen(false)
    setNewMenu(false)
    setHudCalendarOpen(false)
    setSelecting(false)
    setSelected(new Set())
  }

  const openNotes = () => {
    setFindSeed(null)
    setActiveId(null)
    setFinanceOpen(false)
    setRailOpen(false)
    setLibraryOpen(true)
    setHudCalendarOpen(false)
  }

  const appClass = libraryOpen
    ? `app app--classic ${
        classicThreePane ? 'app--3' : classicTwoPane ? 'app--2' : 'app--1'
      } ${activeNote ? 'app--editing' : ''} ${unsynced ? 'app--offline' : ''} ${
        railHidden || focusMode ? 'app--no-rail' : ''
      } ${listHidden || focusMode ? 'app--no-list' : ''} ${
        focusMode ? 'app--focus' : ''
      } ${captureStandalone ? 'app--capture' : ''} ${
        stickyStandalone ? 'app--sticky' : ''
      } ${widgetStandalone ? 'app--widget' : ''}`
    : `app app--hud ${financeOpen ? 'app--finance' : ''} ${activeNote ? 'app--editing' : ''} ${
        unsynced ? 'app--offline' : ''
      } ${captureStandalone ? 'app--capture' : ''} ${
        stickyStandalone ? 'app--sticky' : ''
      } ${widgetStandalone ? 'app--widget' : ''}`

  return (
    <div className={appClass}>
      {unsynced && (
        <button
          type="button"
          className="offline-bar"
          onClick={() => setSyncInfo(true)}
          aria-haspopup="dialog"
          title={store.error || 'Eşitleme ayrıntıları'}
        >
          <span className="offline-bar__dot" aria-hidden="true" />
          <span className="offline-bar__text">
            {offline ? 'Çevrimdışı' : 'Eşitlenemedi'}
            <span className="offline-bar__count">
              {store.pending > 0
                ? `${store.pending} değişiklik bekliyor`
                : offline
                  ? 'yazdıkların cihazda'
                  : 'son eşitleme tamamlanmadı'}
            </span>
          </span>
          <span className="offline-bar__chev" aria-hidden="true">
            ›
          </span>
        </button>
      )}
      <CalendarReminderRuntime onToast={toast} />
      {libraryOpen ? (
        <>
          <Rail
            user={user}
            notes={all}
            filter={filter}
            onFilter={(next) => {
              setFilter(next)
              if (next === 'tasks') stopSelecting()
            }}
            counts={counts}
            notebooks={notebooks}
            tags={tags}
            look={prefs.look}
            onNewMenu={() => {
              void blockLibrary.syncNow()
              setNewMenu(true)
              setRailOpen(false)
            }}
            onCapture={() => {
              setCapture((current) => current ?? { text: '' })
              setRailOpen(false)
            }}
            onNewNotebook={openNewNotebook}
            onManageNotebook={openNotebook}
            onCommands={() => setCommandOpen(true)}
            onVault={() => setVaultOpen(true)}
            onHome={goHome}
            onSettings={() => setSettings(true)}
            onSyncInfo={() => setSyncInfo(true)}
            onSignOut={() => void onSignOut()}
            status={store.status}
            pending={store.pending}
            open={railOpen}
            a11yHidden={paneMode === 3 ? railHidden || focusMode : !railOpen}
            onClose={closeRail}
            onCollapse={() => setRailHidden(true)}
          />
          {railOpen && !classicThreePane && (
            <button
              type="button"
              className="scrim"
              aria-label="Menüyü kapat"
              onClick={closeRail}
            />
          )}
        </>
      ) : (
        <HudDock
          user={user}
          notesOnly={NOTES_ONLY_APP}
          libraryOpen={libraryOpen}
          editing={Boolean(activeNote)}
          status={store.status}
          pending={store.pending}
          onHome={goHome}
          onLibrary={openNotes}
          onSearch={() => setGlobalSearch(true)}
          onCalendar={() => setHudCalendarOpen(true)}
          financeOpen={financeOpen}
          onFinance={() => {
            setLibraryOpen(false)
            setActiveId(null)
            setFinanceOpen(true)
          }}
          onShopping={openKorbApp}
          onSettings={() => setSettings(true)}
          onSync={() => setSyncInfo(true)}
          driveUrl={DRIVE_URL}
          gmailUrl={GMAIL_URL}
          outlookUrl={OUTLOOK_URL}
          onSignOut={onSignOut}
          accountOpen={hudAccountOpen}
          onToggleAccount={() => setHudAccountOpen((open) => !open)}
          onCloseAccount={() => setHudAccountOpen(false)}
        />
      )}

      <section
        className={libraryOpen ? 'list-pane' : 'list-pane hud-library'}
        aria-hidden={!libraryOpen}
        aria-label="Notlar"
      >
        <header className="list-pane__head">
          {libraryOpen && (!classicThreePane || railHidden) && (
            <button
              type="button"
              className="icon-btn"
              ref={railButtonRef}
              onClick={() => {
                if (classicThreePane) setRailHidden(false)
                else setRailOpen(true)
              }}
              aria-label={
                classicThreePane ? 'Kenar menüsünü göster' : 'Menü'
              }
              aria-expanded={classicThreePane ? undefined : railOpen}
              aria-controls="murekkep-rail"
            >
              ☰
            </button>
          )}
          <div className="list-pane__heading">
            <span className="list-pane__eyebrow" aria-hidden="true">
              Mürekkep
            </span>
            <h2>{filterLabel}</h2>
            <small>
              {filter === 'tasks'
                ? `${counts.tasks} açık görev`
                : query.trim() !== deferredQuery.trim()
                  ? 'aranıyor…'
                  : `${visible.length} not${query.trim() ? ' bulundu' : ''}`}
            </small>
          </div>
          <div className="list-pane__actions">
            {filter !== 'tasks' && (
              <button
                type="button"
                className={selecting ? 'icon-btn icon-btn--on' : 'icon-btn'}
                onClick={() => (selecting ? stopSelecting() : startSelecting())}
                title={selecting ? 'Seçimi bitir' : 'Not seç'}
                aria-label={selecting ? 'Seçimi bitir' : 'Not seç'}
                aria-pressed={selecting}
              >
                {selecting ? '✓' : '☑'}
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={() => setGlobalSearch(true)}
              title="Tüm notlarda ara (Ctrl+Shift+F)"
              aria-label="Tüm notlarda ara"
            >
              <svg
                className="list-pane__glyph"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="10.5" cy="10.5" r="6" />
                <path d="m15 15 5 5" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setAskOpen(true)}
              title="Notlarımda sor"
              aria-label="Notlarımda sor"
            >
              ✦
            </button>
            <button
              type="button"
              className="icon-btn list-pane__help"
              onClick={() => setShortcuts(true)}
              title="Klavye kısayolları"
              aria-label="Klavye kısayolları"
            >
              ?
            </button>
          </div>
          <div className="new-host">
            <button
              type="button"
              className="icon-btn list-pane__new"
              onClick={() => {
                void blockLibrary.syncNow()
                setNewMenu((value) => !value)
              }}
              title="Yeni not"
              aria-label="Yeni not"
              aria-haspopup="menu"
              aria-expanded={newMenu}
            >
              ＋
            </button>
            {newMenu && (
              <>
                <button
                  type="button"
                  className="new-host__scrim"
                  aria-label="Menüyü kapat"
                  onClick={() => setNewMenu(false)}
                />
                <div className="new-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="new-menu__blank"
                    onClick={() => startNote()}
                  >
                    <span className="new-menu__name">Boş not</span>
                    <span className="new-menu__hint">
                      Hemen yazmaya başla · Ctrl / ⌘ + N
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="new-menu__blank new-menu__gallery"
                    onClick={() => {
                      setNewMenu(false)
                      setGalleryOpen(true)
                    }}
                  >
                    <span className="new-menu__name">Şablon galerisi</span>
                    <span className="new-menu__hint">
                      Desen, renk ve hazır sayfa birlikte
                    </span>
                  </button>
                  <div className="new-menu__section">
                    <p className="new-menu__label">Şablonla başla</p>
                    {NOTE_TEMPLATES.map((template) => (
                      <button
                        key={template.id}
                        type="button"
                        role="menuitem"
                        onClick={() => startTemplate(template)}
                      >
                        <span className="new-menu__name">{template.label}</span>
                        <span className="new-menu__hint">{template.hint}</span>
                      </button>
                    ))}
                  </div>
                  {(blocks.length > 0 || Boolean(blockLibrary.syncError)) && (
                    <div className="new-menu__section">
                      <p className="new-menu__label">Bloklarım</p>
                      <p className={`new-menu__status ${blockStatusTone}`.trim()}>
                        {blockStatus}
                      </p>
                      {blocks.map((block) => (
                        <div className="new-menu__block" key={block.id}>
                          <button
                            type="button"
                            role="menuitem"
                            className="new-menu__pick"
                            onClick={() => startBlock(block)}
                          >
                            <span className="new-menu__name">
                              {block.name}
                            </span>
                            <span className="new-menu__hint">
                              {blockPreview(block.text)}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="new-menu__drop"
                            title="Bloğu sil"
                            aria-label={`${block.name} bloğunu sil`}
                            onClick={() => forgetBlock(block)}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </header>

        <div className="list-pane__tools">
          <input
            ref={searchRef}
            className="search"
            type="search"
            placeholder={
              filter === 'tasks' ? 'Görevlerde ara…' : 'Notlarda ara…'
            }
            aria-label="Notlarda ara"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && query.trim()) {
                event.preventDefault()
                setGlobalSearch(true)
              }
            }}
          />
          {filter !== 'tasks' && (
            <div className="sort sort--chips" role="group" aria-label="Sıralama">
              {SORTS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={
                    sort === option.id ? 'sort-chip sort-chip--on' : 'sort-chip'
                  }
                  aria-pressed={sort === option.id}
                  aria-label={option.label}
                  onClick={() => setSort(option.id)}
                >
                  {option.short}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="note-list">
          {filter === 'tasks' ? (
            <TaskBoard
              notes={all}
              query={deferredQuery}
              onComplete={(note, index) => {
                store.updateNote(note.id, {
                  body: toggleTaskAt(note.body, index),
                })
                toast('Görev tamamlandı')
              }}
              onDue={(note, index, due) => {
                store.updateNote(note.id, {
                  body: setTaskDue(note.body, index, due),
                })
                toast(due ? 'Görev tarihi kaydedildi' : 'Görev tarihi kaldırıldı')
              }}
              onOpen={(id) => setActiveId(id)}
            />
          ) : (
            <>
          {visible.length === 0 && (
            <NoteListEmpty
              filter={filter}
              query={query}
              onClearQuery={() => setQuery('')}
              onNewNote={() => startNote()}
              onShowAll={() => library('all')}
            />
          )}
          {groups.map(([label, items]) => (
            <section className="note-group" key={label}>
              <h3 className="note-group__title">
                <span>{label}</span>
                <em>{items.length}</em>
              </h3>
              <div className="note-grid">
                {items.map((note, index) => {
                  const found = deferredQuery.trim()
                    ? searchResults.get(note.id)
                    : undefined
                  return (
                  <button
                    key={note.id}
                    type="button"
                    className={`note-card ${CARD_COLOR(note)} ${
                      note.id === activeId && !selecting ? 'note-card--on' : ''
                    } ${selected.has(note.id) ? 'note-card--picked' : ''} ${
                      note.pinned && !note.deleted ? 'note-card--pinned' : ''
                    }`}
                    data-page={note.pageColor}
                    aria-pressed={selecting ? selected.has(note.id) : undefined}
                    onClick={() => {
                      if (Date.now() - suppressClick.current < 500) return
                      if (selecting) {
                        toggleSelected(note.id)
                        return
                      }
                      setActiveId(note.id)
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      openCardMenu(note, event.clientX, event.clientY)
                    }}
                    onPointerDown={(event) => startPress(note, event)}
                    onPointerUp={cancelPress}
                    onPointerMove={cancelPress}
                    onPointerCancel={cancelPress}
                  >
                    <span className="note-card__top">
                      {selecting && (
                        <span className="note-card__check" aria-hidden="true">
                          {selected.has(note.id) ? '✓' : ''}
                        </span>
                      )}
                      <span className="note-card__index" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="note-card__title">
                        {found
                          ? markRanges(
                              note.title.trim() || 'Başlıksız not',
                              found.titleRanges,
                            )
                          : note.title.trim() || 'Başlıksız not'}
                      </span>
                      {note.pinned && !note.deleted && (
                        <span className="note-card__pin" aria-label="Sabitlendi">
                          <span aria-hidden="true">★</span> Sabit
                        </span>
                      )}
                    </span>
                    <span className="note-card__snippet">
                      {found
                        ? markRanges(
                            found.snippet || snippet(note),
                            found.snippet ? found.snippetRanges : [],
                          )
                        : snippet(note)}
                    </span>
                    <span className="note-card__foot">
                      <time dateTime={new Date(note.updatedAt).toISOString()}>
                        {relative(note.updatedAt)}
                      </time>
                      {note.ink.length > 0 && (
                        <span className="note-card__ink" title="El yazısı var">
                          ✍ {note.ink.length}
                        </span>
                      )}
                    </span>
                    {(note.folder || note.tags.length > 0) && (
                      <span className="note-card__tags">
                        {note.folder && (
                          <span className="note-card__folder">{note.folder}</span>
                        )}
                        {note.tags.slice(0, 2).map((tag) => (
                          <span key={tag}>#{tag}</span>
                        ))}
                      </span>
                    )}
                  </button>
                  )
                })}
              </div>
            </section>
          ))}
            </>
          )}
        </div>

        {!classicThreePane &&
          !selecting &&
          !activeNote &&
          filter !== 'tasks' && (
            <button
              type="button"
              className="note-fab"
              aria-label="Yeni not"
              title="Yeni not · Şablon galerisi"
              onClick={() => {
                void blockLibrary.syncNow()
                setGalleryOpen(true)
              }}
            >
              <span aria-hidden="true">＋</span>
            </button>
          )}

        {selecting && filter !== 'tasks' && (
          <div className="bulk-bar" role="region" aria-label="Toplu işlemler">
            <div className="bulk-bar__head">
              <strong>{selection.length} not seçildi</strong>
              <button
                type="button"
                className="link"
                onClick={() =>
                  setSelected(new Set(visible.map((note) => note.id)))
                }
              >
                Tümünü seç
              </button>
              <button type="button" className="link" onClick={stopSelecting}>
                Vazgeç
              </button>
            </div>

            {selection.length > 0 &&
              (filter === 'trash' ? (
                <div className="bulk-bar__actions">
                  <button type="button" className="ghost" onClick={bulkRestore}>
                    Geri yükle
                  </button>
                  <button
                    type="button"
                    className="ghost ghost--danger"
                    onClick={bulkPurge}
                  >
                    Kalıcı sil
                  </button>
                </div>
              ) : (
                <>
                  <div className="bulk-bar__actions">
                    <select
                      aria-label="Deftere taşı"
                      value=""
                      onChange={(event) => {
                        const value = event.target.value
                        if (!value) return
                        bulkMove(value === '__none' ? '' : value)
                      }}
                    >
                      <option value="">Deftere taşı…</option>
                      <option value="__none">Defter yok</option>
                      {notebooks.map(([name]) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="ghost" onClick={bulkArchive}>
                      Arşivle
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        setBatchPrint({ notes: selection, title: 'Seçili notlar' })
                        stopSelecting()
                      }}
                    >
                      PDF
                    </button>
                    <button
                      type="button"
                      className="ghost ghost--danger"
                      onClick={bulkTrash}
                    >
                      Çöpe taşı
                    </button>
                  </div>
                  <form className="bulk-bar__tag" onSubmit={bulkAddTag}>
                    <input
                      value={bulkTag}
                      maxLength={40}
                      placeholder="Etiket ekle…"
                      aria-label="Seçili notlara etiket ekle"
                      onChange={(event) => setBulkTag(event.target.value)}
                    />
                    <button type="submit">Etiketle</button>
                  </form>
                </>
              ))}
          </div>
        )}

        {cardMenu && (
          <>
            <button
              type="button"
              className="card-menu__scrim"
              aria-label="İşlem menüsünü kapat"
              onClick={closeCardMenu}
            />
            <div
              className="card-menu"
              role="menu"
              style={{ left: cardMenu.x, top: cardMenu.y }}
            >
              <p className="card-menu__title">
                {cardMenu.note.title.trim() || 'Başlıksız not'}
              </p>
              {menuView !== 'main' && (
                <button
                  type="button"
                  className="card-menu__back"
                  onClick={() => setMenuView('main')}
                >
                  ‹ Geri
                </button>
              )}

              {menuView === 'folder' && (
                <>
                  <p className="card-menu__label">Defter</p>
                  <button
                    type="button"
                    role="menuitem"
                    className={cardMenu.note.folder ? '' : 'card-menu__item-on'}
                    onClick={() => moveToFolder('')}
                  >
                    <span className="card-menu__name">Defter yok</span>
                  </button>
                  {notebooks.map(([name, count]) => (
                    <button
                      key={name}
                      type="button"
                      role="menuitem"
                      className={
                        cardMenu.note.folder === name ? 'card-menu__item-on' : ''
                      }
                      onClick={() => moveToFolder(name)}
                    >
                      <span className="card-menu__name">{name}</span>
                      <span className="card-menu__count">{count}</span>
                    </button>
                  ))}
                  <hr />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const name = window
                        .prompt('Yeni defterin adı')
                        ?.trim()
                        .replace(/\s+/g, ' ')
                        .slice(0, 60)
                      if (!name) return
                      store.createNotebook(name)
                      moveToFolder(name)
                    }}
                  >
                    <span className="card-menu__name">Yeni defter…</span>
                  </button>
                </>
              )}

              {menuView === 'tag' && (
                <>
                  <p className="card-menu__label">Etiket</p>
                  <form
                    className="card-menu__form"
                    onSubmit={(event) => {
                      event.preventDefault()
                      addMenuTag()
                    }}
                  >
                    <input
                      value={menuTag}
                      autoFocus
                      maxLength={40}
                      placeholder="etiket yaz"
                      aria-label="Etiket"
                      onChange={(event) => setMenuTag(event.target.value)}
                    />
                    <button type="submit">Ekle</button>
                  </form>
                  {cardMenu.note.tags.length > 0 && (
                    <div className="card-menu__chips">
                      {cardMenu.note.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          title="Etiketi kaldır"
                          onClick={() => toggleTag(tag)}
                        >
                          #{tag} ×
                        </button>
                      ))}
                    </div>
                  )}
                  {tags.some(([tag]) => !cardMenu.note.tags.includes(tag)) && (
                    <>
                      <p className="card-menu__label">Sık kullanılan</p>
                      {tags.slice(0, 6).map(([tag, count]) =>
                        cardMenu.note.tags.includes(tag) ? null : (
                          <button
                            key={tag}
                            type="button"
                            role="menuitem"
                            onClick={() => toggleTag(tag)}
                          >
                            <span className="card-menu__name">#{tag}</span>
                            <span className="card-menu__count">{count}</span>
                          </button>
                        ),
                      )}
                    </>
                  )}
                </>
              )}

              {menuView !== 'main' ? null : cardMenu.note.deleted ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      store.updateNote(cardMenu.note.id, { deleted: false })
                      toast('Not geri yüklendi')
                      closeCardMenu()
                    }}
                  >
                    Geri yükle
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="danger"
                    onClick={() => {
                      store.purgeNote(cardMenu.note.id)
                      if (activeId === cardMenu.note.id) setActiveId(null)
                      toast('Not kalıcı olarak silindi')
                      closeCardMenu()
                    }}
                  >
                    Kalıcı olarak sil
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      store.updateNote(cardMenu.note.id, {
                        pinned: !cardMenu.note.pinned,
                      })
                      toast(
                        cardMenu.note.pinned
                          ? 'Sabitleme kaldırıldı'
                          : 'Not sabitlendi',
                      )
                      closeCardMenu()
                    }}
                  >
                    {cardMenu.note.pinned
                      ? 'Sabitlemeyi kaldır'
                      : 'Sabitle'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      store.updateNote(cardMenu.note.id, {
                        archived: !cardMenu.note.archived,
                      })
                      toast(
                        cardMenu.note.archived
                          ? 'Arşivden çıkarıldı'
                          : 'Not arşivlendi',
                      )
                      closeCardMenu()
                    }}
                  >
                    {cardMenu.note.archived ? 'Arşivden çıkar' : 'Arşivle'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setMenuView('folder')}
                  >
                    <span className="card-menu__name">Deftere taşı</span>
                    <span className="card-menu__chev">›</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setMenuView('tag')}
                  >
                    <span className="card-menu__name">Etiket ekle</span>
                    <span className="card-menu__chev">›</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const note = cardMenu.note
                      const copy = store.createNote({
                        title: `${note.title.trim() || 'Başlıksız not'} (kopya)`.slice(
                          0,
                          300,
                        ),
                        body: note.body,
                        tags: [...note.tags],
                        folder: note.folder,
                        color: note.color,
                        ink: note.ink,
                        template: note.template,
                        pageColor: note.pageColor,
                      })
                      setActiveId(copy.id)
                      toast('Not çoğaltıldı')
                      closeCardMenu()
                    }}
                  >
                    Çoğalt
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const note = cardMenu.note
                      void copyText(noteToText(note)).then((ok) =>
                        toast(
                          ok
                            ? 'Not panoya kopyalandı'
                            : 'Panoya kopyalanamadı',
                        ),
                      )
                      closeCardMenu()
                    }}
                  >
                    Metni kopyala
                  </button>
                  <hr />
                  <button
                    type="button"
                    role="menuitem"
                    className="danger"
                    onClick={() => {
                      store.updateNote(cardMenu.note.id, {
                        deleted: true,
                        pinned: false,
                      })
                      if (activeId === cardMenu.note.id) setActiveId(null)
                      toast('Not çöpe taşındı')
                      closeCardMenu()
                    }}
                  >
                    Çöpe taşı
                  </button>
                </>
              )}
            </div>
          </>
        )}
        <button
          type="button"
          className="list-pane__collapse"
          onClick={() => setListHidden(true)}
          title="Not listesini gizle"
          aria-label="Not listesini gizle"
        >
          ‹
        </button>
      </section>

      <main className="pane">
        {libraryOpen && listHidden && !activeNote && (
          <button
            type="button"
            className="pane__show-list"
            onClick={() => setListHidden(false)}
            title="Not listesini göster"
          >
            <span aria-hidden="true">☰</span> Notları göster
          </button>
        )}
        {activeNote ? (
          <motion.div
            key={`stage-${activeNote.id}`}
            className="hud-editor"
            initial={{ opacity: 0, scale: 0.945 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 180, damping: 24 }}
          >
          <NoteEditor
            key={activeNote.id}
            note={activeNote}
            initialFind={
              findSeed?.noteId === activeNote.id ? findSeed.query : ''
            }
            status={store.status}
            penOnly={prefs.penOnly}
            onPenOnlyChange={(value) => setPrefs({ penOnly: value })}
            autoContrast={prefs.autoContrast}
            searchLetters={prefs.searchLetters}
            onSearchLetters={(value) => setPrefs({ searchLetters: value })}
            lineSpacing={prefs.lineSpacing}
            onLineSpacing={(value) => setPrefs({ lineSpacing: value })}
            aiProvider={prefs.aiProvider}
            notes={all}
            onOpenNote={(id) => {
              setFindSeed(null)
              setActiveId(id)
            }}
            zen={focusMode}
            onZenChange={(value) => {
              setFocusMode(value)
              if (value) {
                setRailHidden(false)
                setListHidden(false)
              }
            }}
            onShowList={
              listHidden && !focusMode ? () => setListHidden(false) : undefined
            }
            onOpenLink={(title) => {
              const needle = fold(title.trim())
              const match = all.find(
                (item) =>
                  !item.deleted && fold(item.title.trim()) === needle,
              )
              if (match) {
                setFindSeed(null)
                setActiveId(match.id)
                return
              }
              const created = store.createNote({ title: title.slice(0, 300) })
              setFindSeed(null)
              setActiveId(created.id)
              toast(`“${title}” notu oluşturuldu`)
            }}
            onBack={() => {
              setFindSeed(null)
              setActiveId(null)
            }}
            onChange={(patch, options) =>
              store.updateNote(activeNote.id, patch, options)
            }
            onPurge={() => {
              store.purgeNote(activeNote.id)
              setActiveId(null)
              toast('Not kalıcı olarak silindi')
            }}
            onToast={toast}
            onSaveBlock={rememberBlock}
          />
          </motion.div>
        ) : financeOpen ? (
          <FinanceScreen onBack={goHome} />
        ) : libraryOpen ? (
          <Welcome
            onNew={() => startNote()}
            hasNotes={all.some((note) => !note.deleted)}
          />
        ) : (
          <HudHome
            user={user}
            city={cityById(prefs.city)}
            hudLayout={prefs.hud}
            onHudLayoutChange={(hud) => setPrefs({ hud })}
            taskNotes={all}
            total={counts.all}
            counts={counts}
            notebooks={notebooks}
            status={store.status}
            pending={store.pending}
            onNew={() => startNote()}
            onLibrary={openNotes}
            onSearch={() => setGlobalSearch(true)}
            onOpenTask={(noteId) => {
              setFindSeed(null)
              setActiveId(noteId)
              if (!store.notes[noteId]) void store.loadNote(noteId)
            }}
            onOpenTasks={() => {
              openNotes()
              setFilter('tasks')
              setQuery('')
            }}
            calendarOpen={hudCalendarOpen}
            onOpenCalendar={() => setHudCalendarOpen(true)}
            onCloseCalendar={() => setHudCalendarOpen(false)}
            weatherOpen={hudWeatherOpen}
            onOpenWeather={() => setHudWeatherOpen(true)}
            onCloseWeather={() => setHudWeatherOpen(false)}
            pickerOpen={hudPickerOpen}
            onTogglePicker={() => setHudPickerOpen((open) => !open)}
            onClosePicker={() => setHudPickerOpen(false)}
            onToggleTask={(noteId, index) => {
              const note = store.notes[noteId]
              if (!note || note.deleted) return
              store.updateNote(noteId, {
                body: toggleTaskAt(note.body, index),
              })
            }}
            onAddTask={addHudTask}
            exitDay={prefs.exitDay}
            onExitDay={(day) => setPrefs({ exitDay: day })}
            onExitBody={saveExitBody}
            onQuickCapture={saveHudCapture}
            shoppingCapture={
              !NOTES_ONLY_APP &&
              typeof window.MurekkepNative?.addShoppingItem === 'function'
            }
          />
        )}
      </main>

      <datalist id="murekkep-folders">
        {notebooks.map(([name]) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {globalSearch && (
        <SearchModal
          notes={all}
          notebooks={notebooks}
          tags={tags}
          initialQuery={query.trim()}
          onOpen={(noteId, search) => {
            setGlobalSearch(false)
            setFindSeed({ noteId, query: search })
            setActiveId(noteId)
            if (!store.notes[noteId]) void store.loadNote(noteId)
          }}
          onClose={() => setGlobalSearch(false)}
        />
      )}

      {batchPrint && (
        <Suspense fallback={null}>
          <BatchPrintModal
            notes={batchPrint.notes}
            title={batchPrint.title}
            lineSpacing={prefs.lineSpacing}
            onToast={toast}
            onClose={() => setBatchPrint(null)}
          />
        </Suspense>
      )}

      {vaultOpen && <VaultModal onClose={() => setVaultOpen(false)} />}

      {commandOpen && (
        <CommandPalette
          commands={commands}
          notes={all}
          pinnedCommands={prefs.pinnedCommands}
          onTogglePin={togglePinnedCommand}
          onOpenNote={(noteId) => {
            setFindSeed(null)
            setActiveId(noteId)
            if (!store.notes[noteId]) void store.loadNote(noteId)
          }}
          onClose={() => setCommandOpen(false)}
        />
      )}

      {askOpen && (
        <AskNotesModal
          onOpenNote={(id) => {
            setFindSeed(null)
            setActiveId(id)
            if (!store.notes[id]) void store.loadNote(id)
          }}
          onClose={() => setAskOpen(false)}
        />
      )}

      {settings && (
        <SettingsModal
          prefs={prefs}
          onPrefs={setPrefs}
          user={user}
          stats={stats}
          onBackup={backupAll}
          onRestore={(file) => void restoreBackup(file)}
          onLegacyImport={() => void importLegacy()}
          legacyBusy={legacyBusy}
          onExportMarkdown={exportAllMarkdown}
          onImportMarkdown={(files) => void importMarkdown(files)}
          onImportKeep={(files) => void importKeep(files)}
          keepBusy={keepBusy}
          keepProgress={keepProgress}
          onSignOut={() => void onSignOut()}
          onClose={() => setSettings(false)}
        />
      )}

      {bookModal && (
        <Modal
          title={bookModal.isNew ? 'Yeni defter' : 'Defteri düzenle'}
          onClose={() => setBookModal(null)}
        >
          <form className="book-form" onSubmit={saveNotebook}>
            <label className="book-form__label" htmlFor="book-name">
              Defter adı
            </label>
            <input
              id="book-name"
              className="book-form__input"
              autoFocus
              maxLength={60}
              value={bookDraft}
              placeholder="Örn. Ders notları"
              onChange={(event) => setBookDraft(event.target.value)}
            />
            <p className="book-form__hint">
              {bookModal.isNew
                ? 'Boş defter hemen oluşur ve diğer cihazlarında da görünür. Not eklemek için kart menüsünden “Deftere taşı”yı kullan.'
                : `${notebooks.find(([name]) => name === bookModal.name)?.[1] ?? 0} not bu defterde. Adı değiştirmek notları da birlikte taşır.`}
            </p>
            <div className="book-form__actions">
              {!bookModal.isNew && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    const bookNotes = all.filter(
                      (note) => !note.deleted && note.folder === bookModal.name,
                    )
                    if (!bookNotes.length) {
                      toast('Bu defterde PDF’ye girecek not yok.')
                      return
                    }
                    const name = bookModal.name
                    setBookModal(null)
                    setBatchPrint({ notes: bookNotes, title: name })
                  }}
                >
                  Defteri PDF yap
                </button>
              )}
              {!bookModal.isNew && (
                <button
                  type="button"
                  className={bookConfirm ? 'danger on' : 'danger'}
                  onClick={() => (bookConfirm ? removeNotebook() : setBookConfirm(true))}
                >
                  {bookConfirm ? 'Emin misin? Defteri sil' : 'Defteri sil'}
                </button>
              )}
              <button type="submit" className="primary">
                Kaydet
              </button>
            </div>
          </form>
        </Modal>
      )}

      {syncInfo && (
        <SyncModal
                      status={store.status}
            syncedAt={store.syncedAt}
            pending={store.pending}
            pendingNotes={store.pendingNotes}
            error={store.error}
          notesCount={all.filter((note) => !note.deleted).length}
          onSync={startSync}
          onDemo={
            SYNC_DEMO
              ? () =>
                  void syncWithToast(
                    () =>
                      new Promise((resolve) =>
                        window.setTimeout(() => resolve({ ok: true }), 1200),
                      ),
                  )
              : undefined
          }
          onClose={() => setSyncInfo(false)}
        />
      )}

      {shortcuts && (
        <Modal title="Klavye kısayolları" onClose={() => setShortcuts(false)}>
          <ul className="shortcut-list">
            {SHORTCUTS.map(([keys, label]) => (
              <li key={keys}>
                <span>{label}</span>
                <kbd>{keys}</kbd>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {widgetStandalone && (
        <DesktopNotes
          notes={all.filter((note) => !note.deleted && !note.archived)}
          canPin={Boolean(desktop)}
          onOpen={openWidgetNote}
          onCompose={composeFromWidget}
          onRefresh={() => void store.syncNow()}
          onClose={() => window.close()}
          onMode={pinWidget}
          mode={widgetMode}
        />
      )}

      {stickyStandalone && (
        <StickyNote
          storageKey={`murekkep.sticky.${user.id}`}
          onSave={saveSticky}
        />
      )}

      {capture && (
        <CapturePanel
          initialText={capture.text}
          folders={notebooks.map(([name]) => name)}
          defaultFolder={filter.startsWith('folder:') ? filter.slice(7) : ''}
          standalone={captureStandalone}
          onSave={saveCapture}
          onClose={() => setCapture(null)}
        />
      )}

      {galleryOpen && (
        <TemplateGallery
          starters={GALLERY_STARTERS}
          onStarter={startGalleryStarter}
          onCreate={({ template, pageColor }) =>
            startGalleryNote(template, pageColor)
          }
          onClose={() => setGalleryOpen(false)}
        />
      )}

      <Toaster
        position="bottom-center"
        /* Clear of the editor's save line and the HUD dock: a toast must not
           sit on the status it is reporting on. */
        offset={84}
        /* Sonner drops to 16px on phones, which would sit on the save line. */
        mobileOffset={{ bottom: 88 }}
        gap={6}
        visibleToasts={3}
        style={{ width: 'min(92vw, 420px)' }}
        /* The app's own messages carry no icons; Sonner adds them by default. */
        icons={{ success: null, error: null, info: null, warning: null }}
        toastOptions={{
          className: 'mk-toast',
          duration: 2800,
          style: {
            '--normal-bg': 'var(--ink)',
            '--normal-text': 'var(--bg)',
            '--normal-border': 'transparent',
            borderRadius: '999px',
            padding: '9px 15px',
            width: '100%',
            fontFamily: 'var(--ui)',
            fontSize: '12px',
          } as React.CSSProperties,
        }}
      />
    </div>
  )
}

/* --------------------------------- root --------------------------------- */

/**
 * A failed render used to leave the whole window empty. Notes are already on
 * the device, so a plain message and a reload button are enough to recover.
 */
class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash">
        <span className="brand__mark brand__mark--lg" aria-hidden="true">
          M
        </span>
        <h1>Defter açılamadı</h1>
        <p>
          Uygulama beklenmedik bir hatayla durdu. Notların bu cihazda güvende;
          yeniden yüklemek genellikle yeterli olur.
        </p>
        <pre>{this.state.error.message || 'Bilinmeyen hata'}</pre>
        <div className="crash__actions">
          <button
            className="primary"
            type="button"
            onClick={() => window.location.reload()}
          >
            Yeniden yükle
          </button>
          {desktop?.clearCache && (
            <button
              className="ghost"
              type="button"
              onClick={() => desktop?.clearCache?.()}
            >
              Önbelleği temizle ve aç
            </button>
          )}
        </div>
      </div>
    )
  }
}

function Splash() {
  return (
    <div className="splash">
      <span className="brand__mark brand__mark--lg" aria-hidden="true">
        M
      </span>
      <p>Defterin açılıyor…</p>
    </div>
  )
}

function Root() {
  const session = useSession()

  // Jarvis motion: Lenis, magnetic buttons, aurora parallax, scroll hairline.
  useJarvisMotion()

  useEffect(() => {
    void api('/api/health').catch(() => undefined)
  }, [])

  if (session.loading) return <Splash />

  return (
    <>
      {/* Decorative only: the aurora sits behind every surface. */}
      <div className="jv-aurora" aria-hidden="true">
        <span className="jv-aurora__blob jv-aurora__blob--one" />
        <span className="jv-aurora__blob jv-aurora__blob--two" />
        <span className="jv-aurora__blob jv-aurora__blob--three" />
        <span className="jv-aurora__blob jv-aurora__blob--four" />
      </div>
      <div className="jv-cursor" aria-hidden="true" />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={session.user?.id ?? 'auth'}
          className="jv-screen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          {session.user ? (
            <Workspace
              key={session.user.id}
              user={session.user}
              onSignOut={session.signOut}
            />
          ) : (
            <AuthScreen
              onPassword={session.signInWithPassword}
              onRegister={session.signUpWithPassword}
              onRetry={session.refresh}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </>
  )
}

installErrorReporting()
createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <MotionConfig reducedMotion="user">
      <Root />
    </MotionConfig>
  </AppErrorBoundary>,
)

// A service worker is what turns the site into an installable app on Windows
// (Edge/Chrome) and Android. The desktop shell always loads the live site and
// has no use for one: a cached worker there can pin an old bundle or crash the
// renderer, so the shell unregisters instead.
if (desktop) {
  const registrations = navigator.serviceWorker?.getRegistrations?.()
  if (registrations)
    void registrations
      .then((items) =>
        Promise.all(items.map((item) => item.unregister())).catch(() => undefined),
      )
      .catch(() => undefined)
} else if ('serviceWorker' in navigator) {
  const register = () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  }
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register)
}
