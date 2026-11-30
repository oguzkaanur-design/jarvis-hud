import { useEffect, useRef, useState } from 'react'
import { desktop } from './desktop'

export type CaptureDraft = {
  text: string
  folder: string
  tag: string
}

type Props = {
  initialText?: string
  folders: string[]
  defaultFolder?: string
  onSave: (draft: CaptureDraft) => void
  onClose: () => void
  /** True when this window was opened just for a capture (desktop shell). */
  standalone?: boolean
}

/**
 * The Windows shell's desktop sticky note: the same save path as the capture
 * panel, but the window stays open, the unsaved draft stays on this device and
 * saving does not close it.
 */
export function StickyNote({
  storageKey,
  onSave,
}: {
  storageKey: string
  onSave: (text: string) => void
}) {
  const [text, setText] = useState(() => {
    try {
      return window.localStorage.getItem(storageKey) ?? ''
    } catch {
      return ''
    }
  })
  const [status, setStatus] = useState('')
  const area = useRef<HTMLTextAreaElement | null>(null)
  const timer = useRef<number | undefined>(undefined)

  // A draft survives closing the window, a reload and an app restart.
  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, text)
    } catch {
      // Without storage the note still works for this session.
    }
  }, [storageKey, text])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const flash = (message: string) => {
    setStatus(message)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStatus(''), 1800)
  }

  const save = () => {
    if (!text.trim()) {
      flash('Önce bir şey yaz.')
      area.current?.focus()
      return
    }
    onSave(text)
    setText('')
    flash('Nota eklendi')
    area.current?.focus()
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
      event.preventDefault()
      save()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="sticky-note">
      <header className="sticky-note__bar">
        <span className="sticky-note__dot" aria-hidden="true" />
        <span className="sticky-note__label">Jarvis — yapışkan not</span>
        <button
          type="button"
          className="sticky-note__close"
          onClick={() => window.close()}
          aria-label="Kapat"
        >
          ×
        </button>
      </header>
      <textarea
        ref={area}
        className="sticky-note__text"
        value={text}
        placeholder="Aklına geleni yaz…"
        aria-label="Yapışkan not"
        autoFocus
        onChange={(event) => setText(event.target.value)}
      />
      <footer className="sticky-note__foot">
        <span className="sticky-note__hint" role="status">
          {status || 'Ctrl/⌘ + Enter ile kaydet'}
        </span>
        <button type="button" className="primary" onClick={save}>
          Nota ekle
        </button>
      </footer>
    </div>
  )
}

/**
 * Two seconds from thought to note: one textarea, an optional notebook/tag and
 * the clipboard one keystroke away. The desktop shell and the Android share
 * target open this same panel.
 */
export function CapturePanel({
  initialText = '',
  folders,
  defaultFolder = '',
  onSave,
  onClose,
  standalone = false,
}: Props) {
  const [text, setText] = useState(initialText)
  const [folder, setFolder] = useState(defaultFolder)
  const [tag, setTag] = useState('')
  const [error, setError] = useState('')
  const [clipboardBusy, setClipboardBusy] = useState(false)
  const area = useRef<HTMLTextAreaElement | null>(null)

  const close = () => {
    onClose()
    // A capture-only Electron window has nothing left to show.
    if (standalone && desktop) window.close()
  }

  const save = () => {
    if (!text.trim()) {
      setError('Önce bir şey yaz ya da panodan al.')
      area.current?.focus()
      return
    }
    onSave({ text, folder, tag })
    if (standalone && desktop) window.close()
  }

  const pasteClipboard = async () => {
    setClipboardBusy(true)
    setError('')
    try {
      const clip = await navigator.clipboard.readText()
      if (!clip.trim()) {
        setError('Panoda metin yok.')
        return
      }
      setText((current) => (current.trim() ? `${current.trimEnd()}\n${clip}` : clip))
      area.current?.focus()
    } catch {
      setError('Pano okunamadı; metni Ctrl/⌘ + V ile yapıştır.')
    } finally {
      setClipboardBusy(false)
    }
  }

  useEffect(() => {
    area.current?.focus()
    area.current?.setSelectionRange(initialText.length, initialText.length)
  }, [initialText])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.key === 'Enter') {
        event.preventDefault()
        save()
      } else if (event.shiftKey && event.key.toLowerCase() === 'v') {
        event.preventDefault()
        void pasteClipboard()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div
      className="modal capture-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Hızlı yakalama"
    >
      <button className="modal__scrim" aria-label="Kapat" onClick={close} />
      <div className="modal__card capture">
        <header className="modal__head">
          <h2>Hızlı yakalama</h2>
          <button className="icon-btn" onClick={close} aria-label="Kapat">
            ×
          </button>
        </header>
        <div className="capture__body">
          <textarea
            ref={area}
            className="capture__text"
            value={text}
            rows={6}
            placeholder="Aklına geleni yaz… İlk satır notun başlığı olur."
            aria-label="Hızlı not metni"
            onChange={(event) => {
              setText(event.target.value)
              if (error) setError('')
            }}
          />

          <div className="capture__meta">
            <select
              className="sort"
              value={folder}
              aria-label="Defter"
              onChange={(event) => setFolder(event.target.value)}
            >
              <option value="">Defter yok</option>
              {folders.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <input
              className="capture__tag"
              value={tag}
              maxLength={40}
              placeholder="#etiket"
              aria-label="Etiket"
              onChange={(event) => setTag(event.target.value)}
            />
            <button
              type="button"
              className="ghost"
              onClick={() => void pasteClipboard()}
              disabled={clipboardBusy}
            >
              {clipboardBusy ? 'Panodan alınıyor…' : 'Panodan al'}
            </button>
          </div>

          {error && <p className="capture__error">{error}</p>}

          <div className="capture__actions">
            <span className="capture__hint">
              Ctrl/⌘ + Enter ile kaydet · Ctrl/⌘ + Shift + V panodan al
            </span>
            <button type="button" className="primary" onClick={save}>
              Nota ekle
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
