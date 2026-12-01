import type { Note } from '../shared/types'
import type { WidgetMode } from './desktop'

type Props = {
  notes: Note[]
  /** Opens the note in the main window. */
  onOpen: (id: string) => void
  /** Opens the quick capture panel in the main window. */
  onCompose: () => void
  onRefresh: () => void
  onClose: () => void
  onMode: (mode: WidgetMode) => void
  mode: WidgetMode
  /** The layer switch only exists in the Windows shell. */
  canPin: boolean
}

const MAX_CARDS = 6

/** Markdown noise is not worth showing on a small desktop card. */
function plain(body: string) {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\{color:#[0-9a-fA-F]{3,8}\}|\{\/color\}/g, '')
    .replace(/\{size:[0-9.]+\}|\{\/size\}/g, '')
    .replace(/\{u\}|\{\/u\}/g, '')
    .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s*)?/gm, '')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/[`*_~>|]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function when(timestamp: number) {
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

/**
 * The Windows shell's desktop notes: pinned notes first, then the most recently
 * edited ones, as small cards on the wallpaper. In “desktop” mode other windows
 * cover the board; “top” keeps it above them. Cards are read-only; clicking one
 * opens it in the main window.
 */
export function DesktopNotes({
  notes,
  onOpen,
  onCompose,
  onRefresh,
  onClose,
  onMode,
  mode,
  canPin,
}: Props) {
  const cards = [...notes]
    .sort(
      (left, right) =>
        Number(right.pinned) - Number(left.pinned) ||
        right.updatedAt - left.updatedAt,
    )
    .slice(0, MAX_CARDS)

  return (
    <div className="notes-widget">
      <header className="notes-widget__bar">
        <span className="notes-widget__dot" aria-hidden="true" />
        <span className="notes-widget__brand">Jarvis — masaüstü</span>
        {canPin && (
          <button
            type="button"
            className={mode === 'top' ? 'notes-widget__btn on' : 'notes-widget__btn'}
            title={
              mode === 'top'
                ? 'Masaüstü katmanına bırak (diğer pencerelerin altına)'
                : 'Her şeyin üstüne sabitle'
            }
            aria-pressed={mode === 'top'}
            onClick={() => onMode(mode === 'top' ? 'desktop' : 'top')}
          >
            📌
          </button>
        )}
        <button
          type="button"
          className="notes-widget__btn"
          title="Yenile"
          aria-label="Notları yenile"
          onClick={onRefresh}
        >
          ↻
        </button>
        <button
          type="button"
          className="notes-widget__btn"
          title="Kapat"
          aria-label="Kapat"
          onClick={onClose}
        >
          ×
        </button>
      </header>

      <div className="notes-widget__list">
        {cards.length === 0 && (
          <p className="notes-widget__empty">
            Sabitlediğin notlar burada görünür. Bir notu ★ ile sabitle ya da
            aşağıdan yeni bir tane yaz.
          </p>
        )}

        {cards.map((note) => (
          <button
            key={note.id}
            type="button"
            className="note-widget"
            onClick={() => onOpen(note.id)}
            title="Notu aç"
          >
            <span className="note-widget__head">
              <span className="note-widget__title">
                {note.title.trim() || 'Başlıksız not'}
              </span>
              {note.pinned && (
                <span className="note-widget__pin" aria-label="Sabitlendi">
                  ★
                </span>
              )}
            </span>
            <span className="note-widget__preview">
              {plain(note.body) || 'El yazısı notu'}
            </span>
            <span className="note-widget__meta">
              {note.folder && <span>{note.folder}</span>}
              <span>{when(note.updatedAt)}</span>
            </span>
          </button>
        ))}
      </div>

      <footer className="notes-widget__foot">
        <button type="button" className="primary" onClick={onCompose}>
          ＋ Hızlı not
        </button>
      </footer>
    </div>
  )
}
