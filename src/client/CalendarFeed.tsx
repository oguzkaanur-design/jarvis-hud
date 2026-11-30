import { useEffect, useState } from 'react'
import { loadCalendarLink, type CalendarLink } from './calendar'

/**
 * A task date is a good fit for the phone calendar: the calendar app can
 * remind even when the PWA is closed. The Worker signs this feed per account.
 */
export function CalendarFeed() {
  const [link, setLink] = useState<CalendarLink | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let live = true
    setLink(null)
    setError('')
    void loadCalendarLink()
      .then((next) => {
        if (live) setLink(next)
      })
      .catch((cause) => {
        if (live)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Takvim bağlantısı alınamadı.',
          )
      })
    return () => {
      live = false
    }
  }, [attempt])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2200)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    if (!link) return
    if (!navigator.clipboard) {
      window.prompt('Takvim bağlantısını kopyala', link.url)
      return
    }
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
    } catch {
      window.prompt('Takvim bağlantısını kopyala', link.url)
    }
  }

  return (
    <section
      className="calendar-feed"
      aria-label="Telefon takvimi aboneliği"
    >
      <div className="calendar-feed__head">
        <span className="calendar-feed__glyph" aria-hidden="true">
          ▦
        </span>
        <div>
          <strong>Telefon takvimine abone ol</strong>
          <span>
            Tarihli açık görevler, görev günü 09:00'da 15 dakikalık hatırlatma
            etkinliği olarak eklenir.
          </span>
        </div>
      </div>

      {error ? (
        <div className="calendar-feed__error">
          <p>{error}</p>
          <button
            type="button"
            className="ghost"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Yeniden dene
          </button>
        </div>
      ) : link ? (
        <>
          <div className="calendar-feed__actions">
            <a className="primary" href={link.webcalUrl}>
              Takvime abone ol
            </a>
            <button type="button" className="ghost" onClick={() => void copy()}>
              {copied ? 'Kopyalandı' : 'Bağlantıyı kopyala'}
            </button>
            <a
              className="ghost"
              href={`${link.url}${link.url.includes('?') ? '&' : '?'}download=1`}
              download="jarvis-gorevler.ics"
            >
              ICS indir
            </a>
          </div>
          <code className="calendar-feed__url" title={link.url}>
            {link.url}
          </code>
          <p className="calendar-feed__hint">
            iPhone'da bağlantı Takvim'i açar. Android'de Google Takvim → Diğer
            takvimler → URL ile ekle. Takvim uygulaması aboneliği kendi yenileme
            sıklığında günceller; uygulama kapalıyken de telefon takvimi
            hatırlatır.
          </p>
          <p className="calendar-feed__hint calendar-feed__hint--warn">
            Bağlantıyı kimseyle paylaşma: takvimindeki görev başlıklarını okur.
          </p>
        </>
      ) : (
        <p className="calendar-feed__hint">Takvim bağlantısı hazırlanıyor…</p>
      )}
    </section>
  )
}
