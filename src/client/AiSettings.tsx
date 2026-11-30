import { useEffect, useState } from 'react'
import { aiStatus, type AiStatus } from './ai'
import type { AiProvider } from './prefs'

const PROVIDERS: { id: AiProvider; label: string; hint: string }[] = [
  { id: 'auto', label: 'Otomatik', hint: 'Önce Gemini, yoğunsa Groq' },
  { id: 'gemini', label: 'Gemini', hint: 'Yalnızca Gemini' },
  { id: 'groq', label: 'Groq', hint: 'Yalnızca Groq' },
]

/**
 * Settings → AI: which provider the editor should use, whether its key is
 * configured, and how much of today's account allowance is spent.
 */
export function AiSettings({
  provider,
  onChange,
}: {
  provider: AiProvider
  onChange: (value: AiProvider) => void
}) {
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void aiStatus()
      .then((next) => {
        if (live) setStatus(next)
      })
      .catch((cause) => {
        if (live)
          setError(cause instanceof Error ? cause.message : 'AI durumu okunamadı.')
      })
    return () => {
      live = false
    }
  }, [])

  const unavailable = (id: AiProvider): boolean => {
    if (!status) return false
    if (id === 'gemini') return !status.gemini
    if (id === 'groq') return !status.groq
    return !status.gemini && !status.groq
  }

  return (
    <section className="setting">
      <h3>AI</h3>
      <div className="setting__row">
        <span>Sağlayıcı</span>
        <div className="segmented">
          {PROVIDERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={provider === item.id ? 'on' : ''}
              disabled={unavailable(item.id)}
              title={
                unavailable(item.id)
                  ? 'Bu sağlayıcının anahtarı tanımlı değil.'
                  : item.hint
              }
              onClick={() => onChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <p className="setting__hint">
        Otomatik seçenek önce Gemini'yi dener; model yoğunsa Groq'a geçer.
        Yalnızca birini seçersen diğerine geçilmez.
      </p>
      {error && <p className="setting__hint">{error}</p>}
      {status && (
        <>
          <div className="ai-usage">
            <span
              className="ai-usage__bar"
              style={{
                width: `${Math.min(
                  100,
                  status.dailyLimit
                    ? (status.usedToday / status.dailyLimit) * 100
                    : 0,
                )}%`,
              }}
            />
          </div>
          <p className="setting__hint">
            Bugün <strong>{status.usedToday}</strong> / {status.dailyLimit} AI
            isteği. Sayaç hesabına bağlıdır ve gece yarısı sıfırlanır.
          </p>
          {!status.gemini && !status.groq && (
            <p className="setting__hint">
              Hiçbir sağlayıcı anahtarı tanımlı değil. Sites → Secrets
              bölümüne <code>GEMINI_API_KEY</code> ya da{' '}
              <code>GROQ_API_KEY</code> ekle.
            </p>
          )}
          {provider === 'gemini' && !status.gemini && (
            <p className="setting__hint">
              Gemini seçili ama anahtar yok; istekler 503 döner.
            </p>
          )}
          {provider === 'groq' && !status.groq && (
            <p className="setting__hint">
              Groq seçili ama anahtar yok; istekler 503 döner.
            </p>
          )}
        </>
      )}
    </section>
  )
}
