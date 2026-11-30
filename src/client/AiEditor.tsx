import { useEffect, useMemo, useState } from 'react'
import {
  AI_ACTIONS,
  AI_COOLDOWN_SECONDS,
  aiSource,
  editWithAi,
  type AiAction,
} from './ai'
import { ApiError } from './api'
import { diffText } from './diff'
import type { AiProvider } from './prefs'

/**
 * Applies one AI pass to the whole note. The result is shown before it touches
 * the note: the body is only replaced when the user presses Uygula, and the
 * editor's undo stack still holds the previous text.
 */
export function AiEditorModal({
  body,
  onApply,
  onClose,
  scope = 'note',
  provider = 'auto',
}: {
  body: string
  onApply: (text: string) => void
  onClose: () => void
  /** `selection` edits only the selected text; the toolbar opens that mode. */
  scope?: 'note' | 'selection'
  /** Settings preference: auto, Gemini only or Groq only. */
  provider?: AiProvider
}) {
  const [busy, setBusy] = useState<AiAction | null>(null)
  const [result, setResult] = useState<{
    action: AiAction
    text: string
    model?: string
  } | null>(null)
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [showDiff, setShowDiff] = useState(true)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  // The Worker rate limits the route; keep the buttons cold for the same window
  // instead of letting the user burn requests on a 429 loop.
  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  const empty = !body.trim()
  const blocked = Boolean(busy) || empty || cooldown > 0

  const run = async (action: AiAction) => {
    setBusy(action)
    setError('')
    setResult(null)
    try {
      const answer = await editWithAi(body, action, provider)
      setResult({ action, text: answer.text, model: answer.model })
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) {
        setCooldown(AI_COOLDOWN_SECONDS)
        setError('')
      } else {
        setError(cause instanceof Error ? cause.message : 'AI yanıt vermedi.')
      }
    } finally {
      setBusy(null)
    }
  }

  const label = result
    ? AI_ACTIONS.find((item) => item.id === result.action)?.label
    : ''
  const source = result ? aiSource(result.model) : null
  const changes = useMemo(
    () => (result && showDiff ? diffText(body, result.text) : null),
    [body, result, showDiff],
  )

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="AI ile düzenle">
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card">
        <header className="modal__head">
          <h2>AI ile düzenle</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Kapat">
            ×
          </button>
        </header>
        <div className="modal__body">
          {!result && (
            <>
              <p className="ai-note">
                {scope === 'selection'
                  ? 'Yalnızca seçili metin önce Gemini\'ye, yoğunsa Groq\'a gönderilir.'
                  : "Notun tamamı önce Gemini'ye, yoğunsa Groq'a gönderilir."}{' '}
                Sonuç önce önizlemede görünür; sen uygulamadan nota yazılmaz.
              </p>
              <div className="ai-actions">
                {AI_ACTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={blocked}
                    onClick={() => void run(item.id)}
                  >
                    <strong>{busy === item.id ? 'Düzenleniyor…' : item.label}</strong>
                    <small>{item.hint}</small>
                  </button>
                ))}
              </div>
              {empty && <p className="ai-note">Not boş; önce birkaç satır yaz.</p>}
              {cooldown > 0 && (
                <p className="ai-note">
                  Çok sık denendi. {cooldown} saniye sonra tekrar deneyebilirsin.
                </p>
              )}
            </>
          )}

          {error && <p className="ai-error">{error}</p>}

          {result && (
            <>
              <p className="ai-note">
                {label} sonucu. Uygularsan notun gövdesi değişir; geri al ile eski
                hâline dönebilirsin.
              </p>
              <div className="ai-source-row">
                {source && (
                  <span
                    className={`ai-source ai-source--${source.provider}`}
                    title={source.model || undefined}
                  >
                    <span className="ai-source__dot" aria-hidden="true" />
                    {source.label}
                  </span>
                )}
                {source?.model && (
                  <span className="ai-source__model">{source.model}</span>
                )}
                <button
                  type="button"
                  className="ai-diff-toggle"
                  aria-pressed={showDiff}
                  onClick={() => setShowDiff((value) => !value)}
                >
                  {showDiff ? 'Düz metin' : 'Değişiklikleri göster'}
                </button>
              </div>
              {changes ? (
                <pre className="ai-preview ai-preview--diff">
                  {changes.map((part, index) =>
                    part.kind === 'same' ? (
                      <span key={index}>{part.text}</span>
                    ) : part.kind === 'add' ? (
                      <ins key={index}>{part.text}</ins>
                    ) : (
                      <del key={index}>{part.text}</del>
                    ),
                  )}
                </pre>
              ) : (
                <pre className="ai-preview">{result.text}</pre>
              )}
              {showDiff && (
                <p className="ai-diff-hint">
                  <del>kaldırılan</del> · <ins>eklenen</ins> metin
                </p>
              )}
              <div className="ai-foot">
                <button
                  type="button"
                  onClick={() => {
                    setResult(null)
                    setError('')
                  }}
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  className="ai-apply"
                  onClick={() => onApply(result.text)}
                >
                  Uygula
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
