import type { ReactNode } from 'react'
import type { AuthUser, Note } from '../shared/types'
import type { Filter, SyncStatus } from './useNotes'

/**
 * The Modern notebook shell.
 *
 * These are the pieces that make the second design a different interface rather
 * than a stylesheet: a shelf of book covers instead of folder rows, notes that
 * read as numbered pages instead of cards, and a compact horizontal shelf for
 * phones. Every action is passed in from `main.tsx`, so both designs run the
 * same note store, sync, search and bulk operations.
 */

const COVER_TONES = ['clay', 'sage', 'ochre', 'slate', 'plum', 'moss'] as const

const tone = (index: number) => COVER_TONES[index % COVER_TONES.length]

const initialsOf = (user: AuthUser): string =>
  (user.name || user.email)
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toLocaleUpperCase('tr')

export type NotesCounts = {
  all: number
  tasks: number
  pinned: number
  archive: number
  trash: number
}

export type NotesLibraryProps = {
  user: AuthUser
  notes: Note[]
  filter: Filter
  onFilter: (filter: Filter) => void
  counts: NotesCounts
  notebooks: [string, number][]
  tags: [string, number][]
  nav: { id: Filter; label: string }[]
  showJarvis: boolean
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
  onCollapse: () => void
}

/**
 * Left panel on a desk, drawer on a phone: the shelf owns the notebooks, while
 * the library filters, capture and account actions stay one tap away.
 */
export function ModernLibrary({
  user,
  filter,
  onFilter,
  counts,
  notebooks,
  tags,
  nav,
  showJarvis,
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
}: NotesLibraryProps) {
  const dot =
    status === 'synced'
      ? 'ok'
      : status === 'offline' || status === 'error'
        ? 'bad'
        : 'busy'
  return (
    <aside
      id="murekkep-rail"
      className={`rail m-library${open ? ' rail--open' : ''}`}
      aria-hidden={a11yHidden || undefined}
      inert={a11yHidden}
    >
      <div className="m-library__brand">
        <span className="m-library__mark" aria-hidden="true">
          M
        </span>
        <div className="m-library__title">
          <strong>Mürekkep</strong>
          <small>Dijital defter</small>
        </div>
        <button
          type="button"
          className="icon-btn m-library__close"
          onClick={onClose}
          aria-label="Menüyü kapat"
        >
          ×
        </button>
        <button
          type="button"
          className="icon-btn m-library__collapse"
          onClick={onCollapse}
          title="Kitaplığı gizle"
          aria-label="Kitaplığı gizle"
        >
          ‹
        </button>
      </div>

      <button type="button" className="m-library__new" onClick={onNewMenu}>
        <span aria-hidden="true">＋</span> Yeni not
      </button>

      <nav className="m-library__nav" aria-label="Kitaplık">
        <div className="m-library__chips">
          {nav.map((item) => (
            <button
              key={item.id}
              type="button"
              className={
                filter === item.id ? 'm-chip m-chip--on' : 'm-chip'
              }
              aria-pressed={filter === item.id}
              onClick={() => {
                onFilter(item.id)
                onClose()
              }}
            >
              {item.label}
              <em>{counts[item.id as keyof NotesCounts]}</em>
            </button>
          ))}
        </div>

        <div className="m-library__section">
          <p className="m-library__label">
            Defterler
            <button
              type="button"
              onClick={onNewNotebook}
              title="Yeni defter"
              aria-label="Yeni defter"
            >
              ＋
            </button>
          </p>
          {notebooks.length === 0 && (
            <p className="m-library__empty">
              Henüz defter yok. İlk kitabını oluştur.
            </p>
          )}
          <div className="m-shelf m-shelf--desk" role="list">
            {notebooks.map(([name, count], index) => (
              <div
                className={`m-book m-book--${tone(index)}`}
                role="listitem"
                key={name}
              >
                <button
                  type="button"
                  className={
                    filter === `folder:${name}`
                      ? 'm-book__open m-book__open--on'
                      : 'm-book__open'
                  }
                  aria-pressed={filter === `folder:${name}`}
                  onClick={() => {
                    onFilter(`folder:${name}`)
                    onClose()
                  }}
                >
                  <span className="m-book__cover" aria-hidden="true">
                    <span className="m-book__spine">
                      <span>{name}</span>
                    </span>
                    <span className="m-book__page">
                      <span className="m-book__count">{count}</span>
                      <span className="m-book__unit">not</span>
                    </span>
                  </span>
                  <span className="m-book__name">{name}</span>
                </button>
                <button
                  type="button"
                  className="m-book__more"
                  title={`${name} defterini düzenle`}
                  aria-label={`${name} defterini düzenle`}
                  onClick={() => onManageNotebook(name)}
                >
                  ⋯
                </button>
              </div>
            ))}
          </div>
        </div>

        {tags.length > 0 && (
          <div className="m-library__section">
            <p className="m-library__label">Etiketler</p>
            <div className="m-library__tags">
              {tags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  className={
                    filter === `tag:${tag}` ? 'm-tag m-tag--on' : 'm-tag'
                  }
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
          </div>
        )}

        <div className="m-library__tools">
          {showJarvis && (
            <button type="button" onClick={onHome}>
              Jarvis panosu
            </button>
          )}
          <button type="button" onClick={onCapture}>
            Hızlı yakalama
          </button>
          <button type="button" onClick={onCommands}>
            Komutlar
          </button>
          <button type="button" onClick={onVault}>
            Kilitli notlar
          </button>
        </div>
      </nav>

      <footer className="m-library__foot">
        <button type="button" className="sync-line" onClick={onSyncInfo}>
          <span className={`sync-dot sync-dot--${dot}`} />
          <span>
            {status === 'synced'
              ? 'Tüm cihazlarda güncel'
              : status === 'saving'
                ? 'Kaydediliyor…'
                : status === 'offline' || status === 'error'
                  ? 'Çevrimdışı'
                  : 'Denetleniyor…'}
            {pending > 0 ? ` · ${pending} bekliyor` : ''}
          </span>
        </button>
        <div className="m-library__account">
          <span className="avatar">{initialsOf(user) || 'M'}</span>
          <div>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>
          <button type="button" className="link" onClick={onSettings}>
            Ayarlar
          </button>
        </div>
        <button
          type="button"
          className="m-library__signout rail__signout link"
          onClick={onSignOut}
        >
          Çıkış yap
        </button>
      </footer>
    </aside>
  )
}

/**
 * Phone shelf: the same notebooks as book spines, laid out sideways so the
 * index keeps its vertical room. Hidden on the three-pane desk, where the full
 * library already shows every cover.
 */
export function ModernShelf({
  notebooks,
  filter,
  onFilter,
  onNewNotebook,
  onManageNotebook,
}: {
  notebooks: [string, number][]
  filter: Filter
  onFilter: (filter: Filter) => void
  onNewNotebook: () => void
  onManageNotebook: (name: string) => void
}) {
  return (
    <div className="m-shelf-scroll">
      <div className="m-shelf m-shelf--phone" role="group" aria-label="Defter rafı">
        {notebooks.map(([name, count], index) => (
          <button
            key={name}
            type="button"
            className={`m-spine m-spine--${tone(index)}${
              filter === `folder:${name}` ? ' m-spine--on' : ''
            }`}
            aria-pressed={filter === `folder:${name}`}
            title={`${name} · ${count} not`}
            onClick={() => onFilter(`folder:${name}`)}
            onContextMenu={(event) => {
              event.preventDefault()
              onManageNotebook(name)
            }}
          >
            <span className="m-spine__cap" aria-hidden="true" />
            <span className="m-spine__name">{name}</span>
            <span className="m-spine__count">{count}</span>
          </button>
        ))}
        <button
          type="button"
          className="m-spine m-spine--add"
          onClick={onNewNotebook}
          aria-label="Yeni defter"
        >
          ＋
        </button>
      </div>
    </div>
  )
}

/**
 * A note as a page: notebook tab, index, serif title, a readable excerpt and
 * quiet metadata. Behaviour (open, select, long-press menu) comes from the same
 * handlers as the Classic card.
 */
export function ModernNoteCard({
  note,
  index,
  active,
  picked,
  selecting,
  title,
  excerpt,
  meta,
  onOpen,
  onToggle,
  onMenu,
  onPressStart,
  onPressEnd,
}: {
  note: Note
  index: number
  active: boolean
  picked: boolean
  selecting: boolean
  title: ReactNode
  excerpt: ReactNode
  meta: string
  onOpen: () => void
  onToggle: () => void
  onMenu: (x: number, y: number) => void
  onPressStart: (event: React.PointerEvent<HTMLButtonElement>) => void
  onPressEnd: () => void
}) {
  return (
    <article
      className={`m-note${active ? ' m-note--on' : ''}${
        picked ? ' m-note--picked' : ''
      }${note.pinned && !note.deleted ? ' m-note--pinned' : ''}`}
    >
      <button
        type="button"
        className="m-note__open"
        aria-pressed={selecting ? picked : undefined}
        aria-current={active ? 'page' : undefined}
        onClick={() => (selecting ? onToggle() : onOpen())}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.clientX, event.clientY)
        }}
        onPointerDown={onPressStart}
        onPointerUp={onPressEnd}
        onPointerMove={onPressEnd}
        onPointerCancel={onPressEnd}
      >
        <span className="m-note__rail" aria-hidden="true">
          {note.folder ? note.folder.slice(0, 1).toLocaleUpperCase('tr') : 'M'}
        </span>
        <span className="m-note__body">
          <span className="m-note__head">
            <span className="m-note__index" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span className="m-note__title">{title}</span>
            {note.pinned && !note.deleted && (
              <span className="m-note__pin" aria-label="Sabitlendi">
                ★
              </span>
            )}
            {selecting && (
              <span className="m-note__check" aria-hidden="true">
                {picked ? '✓' : ''}
              </span>
            )}
          </span>
          <span className="m-note__snippet">{excerpt}</span>
          <span className="m-note__meta">
            <time dateTime={new Date(note.updatedAt).toISOString()}>{meta}</time>
            {note.folder && (
              <span className="m-note__folder">{note.folder}</span>
            )}
            {note.ink.length > 0 && (
              <span className="m-note__ink" title="El yazısı var">
                ✍ {note.ink.length}
              </span>
            )}
            {note.tags.slice(0, 2).map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
          </span>
        </span>
      </button>
    </article>
  )
}
