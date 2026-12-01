/**
 * Jarvis HUD quick capture
 * ---------------------------------------------------------------------------
 * One text field with the destinations that already exist: a new note through
 * `store.createNote`, an open item on the "Görevler" note, and a product for
 * the phone's Korb list. A browser has no Korb, so there the product is kept in
 * the account's "Alışveriş" note and the hint points at the phone. The parent
 * owns the writes; this dialog only chooses the route and collects the text.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'

export type HudCaptureTarget = 'note' | 'task' | 'shopping'

const COPY: Record<
  HudCaptureTarget,
  { placeholder: string; hint: string; action: string }
> = {
  note: {
    placeholder: 'Aklındakini yaz…',
    hint: 'İlk satır başlık, kalanı not gövdesi olur.',
    action: 'Not olarak kaydet',
  },
  task: {
    placeholder: 'Yapılacak işi yaz…',
    hint: '“Görevler” notuna işaretlenmemiş bir madde eklenir.',
    action: 'Görev olarak ekle',
  },
  shopping: {
    placeholder: 'Ürün adı…',
    hint: 'Korb alışveriş listesine tek ürün olarak eklenir.',
    action: 'Alışverişe ekle',
  },
}

/** A browser has no Korb, but the product still has a home (the note). */
const SHOPPING_WITHOUT_KORB = {
  placeholder: 'Ürün adı…',
  hint: 'Telefonundaki Korb’a eklenir; bilgisayarda “Alışveriş” notuna yazılır.',
  action: 'Alışverişe ekle',
}

export function HudQuickCapture({
  onClose,
  onSave,
  showShopping = false,
}: {
  onClose: () => void
  onSave: (target: HudCaptureTarget, text: string) => void
  /** True when the Android bridge can add straight to the phone's Korb list. */
  showShopping?: boolean
}) {
  const [target, setTarget] = useState<HudCaptureTarget>('note')
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const copy =
    target === 'shopping' && !showShopping
      ? SHOPPING_WITHOUT_KORB
      : COPY[target]

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = () => {
    const text = draft.trim()
    if (!text) return
    // A task is one checklist line and a shopping item is one product name,
    // so a multi-line draft is flattened for those destinations only. A note
    // keeps its paragraphs.
    onSave(
      target,
      target === 'task' || target === 'shopping'
        ? text.replace(/\s*\n+\s*/g, ' ').trim()
        : text,
    )
  }

  if (typeof document === 'undefined') return null

  return createPortal(
    <motion.div
      className="hud-capture-layer"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
    >
      <motion.form
        className="hud-capture"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hud-capture-title"
        initial={{ opacity: 0, scale: 0.96, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <span className="hud-capture__glow" aria-hidden="true" />
        <header className="hud-capture__head">
          <span className="hud-capture__icon" aria-hidden="true">
            ✎
          </span>
          <div>
            <p className="hud-capture__eyebrow">Jarvis · yakalama</p>
            <h2 id="hud-capture-title" className="hud-capture__title">
              Hızlı yakala
            </h2>
          </div>
          <button
            type="button"
            className="hud-capture__close"
            aria-label="Hızlı yakalamayı kapat"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <fieldset className="hud-capture__types">
          <legend className="sr-only">Kayıt türü</legend>
          <label
            className={`hud-capture__type${target === 'note' ? ' is-active' : ''}`}
          >
            <input
              type="radio"
              name="hud-capture-target"
              value="note"
              checked={target === 'note'}
              onChange={() => setTarget('note')}
            />
            <span className="hud-capture__type-body">
              <strong>Not</strong>
              <small>Yeni bir nota kaydet</small>
            </span>
          </label>
          <label
            className={`hud-capture__type${target === 'task' ? ' is-active' : ''}`}
          >
            <input
              type="radio"
              name="hud-capture-target"
              value="task"
              checked={target === 'task'}
              onChange={() => setTarget('task')}
            />
            <span className="hud-capture__type-body">
              <strong>Görev</strong>
              <small>Görevler notuna ekle</small>
            </span>
          </label>
          <label
            className={`hud-capture__type${target === 'shopping' ? ' is-active' : ''}`}
          >
            <input
              type="radio"
              name="hud-capture-target"
              value="shopping"
              checked={target === 'shopping'}
              onChange={() => setTarget('shopping')}
            />
            <span className="hud-capture__type-body">
              <strong>Alışveriş</strong>
              <small>{showShopping ? 'Korb listesine ekle' : 'Telefondaki Korb’a'}</small>
            </span>
          </label>
        </fieldset>

        <label className="hud-capture__field" htmlFor="hud-capture-text">
          <span>Metin</span>
          <textarea
            ref={inputRef}
            id="hud-capture-text"
            className="hud-capture__textarea"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                submit()
              }
            }}
            placeholder={copy.placeholder}
            aria-describedby="hud-capture-hint"
            rows={4}
          />
        </label>
        <p id="hud-capture-hint" className="hud-capture__hint">
          {copy.hint}
        </p>

        <footer className="hud-capture__foot">
          <span className="hud-capture__keys">
            <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd>
          </span>
          <button
            type="submit"
            className="hud-btn hud-btn--primary hud-capture__submit"
            disabled={!draft.trim()}
          >
            {copy.action}
          </button>
        </footer>
      </motion.form>
    </motion.div>,
    document.body,
  )
}
