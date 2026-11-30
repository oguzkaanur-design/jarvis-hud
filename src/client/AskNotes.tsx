import { useEffect, useRef, useState } from 'react'
import { aiSource, askNotes, type AskResult } from './ai'

/**
 * Semantic question answering over the account's notes. The Worker embeds the
 * question, indexes notes lazily and sends only the best excerpts to the model;
 * every answer keeps clickable source notes.
 */
export function AskNotesModal({
  onOpenNote,
  onClose,
}: {
  onOpenNote: (id: string) => void
  onClose: () => void
}) {
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<AskResult | null>(null)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const text = question.trim()
    if (!text || busy) return
    setBusy(true)
    setError('')
    setResult(null)
    try {
      setResult(await askNotes(text))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Cevap alınamadı.')
    } finally {
      setBusy(false)
    }
  }

  const source = result?.model ? aiSource(result.model) : null

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Notlarımda sor">
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card ask-notes">
        <header className="modal__head">
          <h2>Notlarımda sor</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Kapat">
            ×
          </button>
        </header>
        <div className="modal__body">
          <form className="ask-notes__form" onSubmit={(event) => void submit(event)}>
            <input
              ref={input}
              value={question}
              maxLength={500}
              placeholder="Örnek: bütçe konusunda ne karar vermiştim?"
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button type="submit" className="ai-apply" disabled={busy || !question.trim()}>
              {busy ? 'Aranıyor…' : 'Sor'}
            </button>
          </form>
          <p className="ai-note">
            Cevap yalnızca notlarından üretilir. İlk soruda notlar indekslenir;
            birkaç saniye sürebilir. Kaynaklar altta tıklanabilir.
          </p>

          {busy && (
            <p className="ai-note">
              Notlar taranıyor ve en yakın parçalar seçiliyor…
            </p>
          )}
          {error && <p className="ai-error">{error}</p>}

          {result && (
            <>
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
                {typeof result.indexed === 'number' && (
                  <span className="ask-notes__count">
                    {result.indexed} not indekslendi
                    {result.total ? ` / ${result.total}` : ''}
                  </span>
                )}
              </div>
              <pre className="ai-preview ask-notes__answer">{result.answer}</pre>
              {result.sources.length > 0 && (
                <div className="ask-notes__sources">
                  <h3>Kaynaklar</h3>
                  {result.sources.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onOpenNote(item.id)
                        onClose()
                      }}
                    >
                      <span className="ask-notes__index">{index + 1}</span>
                      <span>{item.title.trim() || 'Başlıksız not'}</span>
                      <small>
                        {new Date(item.updatedAt).toLocaleDateString('tr-TR', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </small>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
