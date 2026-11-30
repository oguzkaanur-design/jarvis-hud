import { useEffect, useState } from 'react'
import { copyText } from './export'
import {
  createShareLink,
  listShareLinks,
  removeShareLinks,
  revokeShareLink,
  type ShareLink,
} from './share'

const EXPIRY_OPTIONS = [
  { days: 1, label: '1 gün' },
  { days: 7, label: '7 gün' },
  { days: 30, label: '30 gün' },
  { days: 90, label: '90 gün' },
]

function formatDate(value: number): string {
  return new Date(value).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function isExpired(link: ShareLink): boolean {
  return link.expiresAt !== null && link.expiresAt <= Date.now()
}

/**
 * Lists every public link for one note. Each link has its own lifetime and can
 * be revoked without affecting the other links.
 */
export function ShareLinksModal({
  noteId,
  noteTitle,
  onToast,
  onClose,
}: {
  noteId: string
  noteTitle: string
  onToast: (message: string) => void
  onClose: () => void
}) {
  const [links, setLinks] = useState<ShareLink[]>([])
  const [days, setDays] = useState(7)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    void listShareLinks(noteId)
      .then((next) => {
        if (live) setLinks(next)
      })
      .catch((cause) => {
        if (live)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Paylaşım bağlantıları okunamadı.',
          )
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [noteId])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating && !revoking) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [creating, onClose, revoking])

  const copy = async (link: ShareLink) => {
    if (await copyText(link.url)) onToast('Paylaşım bağlantısı kopyalandı')
    else window.prompt('Paylaşım bağlantısı', link.url)
  }

  const create = async () => {
    if (creating) return
    setCreating(true)
    setError('')
    try {
      const link = await createShareLink(noteId, days)
      setLinks((current) => [link, ...current])
      if (await copyText(link.url)) onToast('Süreli bağlantı kopyalandı')
      else window.prompt('Paylaşım bağlantısı', link.url)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Paylaşım bağlantısı oluşturulamadı.',
      )
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (link: ShareLink) => {
    if (revoking) return
    if (!window.confirm('Bu bağlantı artık açılmayacak. İptal edilsin mi?'))
      return
    setRevoking(link.token)
    setError('')
    try {
      await revokeShareLink(link.token)
      setLinks((current) => current.filter((item) => item.token !== link.token))
      onToast('Paylaşım bağlantısı iptal edildi')
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Paylaşım bağlantısı iptal edilemedi.',
      )
    } finally {
      setRevoking(null)
    }
  }

  const revokeAll = async () => {
    if (revoking || links.length === 0) return
    if (
      !window.confirm(
        'Bu notun tüm paylaşım bağlantıları iptal edilsin mi?',
      )
    )
      return
    setRevoking('*')
    setError('')
    try {
      await removeShareLinks(noteId)
      setLinks([])
      onToast('Tüm paylaşım bağlantıları kaldırıldı')
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Paylaşım bağlantıları kaldırılamadı.',
      )
    } finally {
      setRevoking(null)
    }
  }

  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Paylaşım bağlantıları"
    >
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card share-links">
        <header className="modal__head">
          <div>
            <h2>Paylaşım bağlantıları</h2>
            <p className="share-links__note">
              {noteTitle.trim() || 'Başlıksız not'} · salt okunur
            </p>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label="Kapat"
          >
            ×
          </button>
        </header>

        <div className="modal__body">
          <div className="share-links__create">
            <label>
              Son kullanma
              <select
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
                disabled={creating}
              >
                {EXPIRY_OPTIONS.map((option) => (
                  <option key={option.days} value={option.days}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ai-apply"
              disabled={creating}
              onClick={() => void create()}
            >
              {creating ? 'Oluşturuluyor…' : 'Yeni bağlantı'}
            </button>
          </div>
          <p className="ai-note">
            Bağlantı süresi bittiğinde 404 döner. Her bağlantıyı ayrı ayrı
            iptal edebilirsin; notun kendisi değişmez.
          </p>

          {error && <p className="ai-error">{error}</p>}

          {loading ? (
            <p className="ai-note">Bağlantılar yükleniyor…</p>
          ) : links.length === 0 ? (
            <p className="ai-note">Bu not için henüz paylaşım bağlantısı yok.</p>
          ) : (
            <div className="share-links__list">
              {links.map((link) => {
                const expired = isExpired(link)
                const busy = revoking === link.token || revoking === '*'
                return (
                  <div
                    key={link.token}
                    className={
                      expired
                        ? 'share-link share-link--expired'
                        : 'share-link'
                    }
                  >
                    <div className="share-link__meta">
                      <strong>
                        {expired
                          ? 'Süresi doldu'
                          : link.expiresAt === null
                            ? 'Süresiz (eski bağlantı)'
                            : `${formatDate(link.expiresAt)} tarihine kadar`}
                      </strong>
                      <small>
                        Oluşturma: {formatDate(link.createdAt)}
                      </small>
                    </div>
                    <div className="share-link__actions">
                      <button
                        type="button"
                        disabled={expired || busy}
                        onClick={() => void copy(link)}
                      >
                        Kopyala
                      </button>
                      <button
                        type="button"
                        className="share-link__revoke"
                        disabled={busy}
                        onClick={() => void revoke(link)}
                      >
                        {revoking === link.token ? 'İptal ediliyor…' : 'İptal et'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {links.length > 0 && (
            <button
              type="button"
              className="share-links__revoke-all"
              disabled={revoking !== null}
              onClick={() => void revokeAll()}
            >
              Tüm bağlantıları kaldır
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
