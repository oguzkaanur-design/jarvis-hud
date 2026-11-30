import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment, StorageInfo } from '../shared/types'
import { api, ApiError } from './api'
import { extractAttachmentText } from './ai'
import { optimizeImage } from './imageUpload'

export const MAX_UPLOAD = 10 * 1024 * 1024

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export function useAttachments(
  noteId: string | null,
  enabled: boolean,
  onNotice?: (message: string) => void,
) {
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!noteId || !enabled) {
      setAttachments([])
      return
    }
    let live = true
    setLoading(true)
    setError('')
    void api<{ attachments: Attachment[] }>(
      `/api/attachments?noteId=${encodeURIComponent(noteId)}`,
    )
      .then((data) => {
        if (live) setAttachments(data.attachments)
      })
      .catch((cause) => {
        if (live)
          setError(
            cause instanceof Error ? cause.message : 'Ekler yüklenemedi.',
          )
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [noteId, enabled])

  const upload = async (file: File): Promise<Attachment> => {
    if (!noteId) throw new ApiError('Önce notu aç.', 400)
    if (file.size > MAX_UPLOAD)
      throw new ApiError('Dosya 10 MB sınırını aşıyor.', 413)
    const prepared = await optimizeImage(file)
    if (prepared.file.size > MAX_UPLOAD)
      throw new ApiError('Dosya 10 MB sınırını aşıyor.', 413)
    const data = await api<{ attachment: Attachment }>(
      `/api/attachments/${encodeURIComponent(noteId)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': prepared.file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(prepared.file.name),
        },
        body: prepared.file,
      },
    )
    setAttachments((current) => [...current, data.attachment])
    if (prepared.optimized) {
      onNotice?.(
        `Görsel küçültüldü: ${formatBytes(file.size)} → ${formatBytes(
          prepared.file.size,
        )} (WebP)`,
      )
    }
    return data.attachment
  }

  const remove = async (attachment: Attachment): Promise<void> => {
    await api(`/api/attachments/${encodeURIComponent(attachment.id)}`, {
      method: 'DELETE',
    })
    setAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    )
  }

  return { attachments, upload, remove, loading, error }
}

function FileViewer({
  attachment,
  onInsertText,
  onClose,
}: {
  attachment: Attachment
  onInsertText?: (text: string) => void
  onClose: () => void
}) {
  const isImage = attachment.mime.startsWith('image/')
  const [url, setUrl] = useState('')
  const [ocr, setOcr] = useState('')
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrError, setOcrError] = useState('')

  useEffect(() => {
    if (isImage) return
    let live = true
    let objectUrl = ''
    void fetch(`/api/files/${encodeURIComponent(attachment.id)}`)
      .then((response) => (response.ok ? response.blob() : Promise.reject()))
      .then((blob) => {
        if (!live) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => setUrl(''))
    return () => {
      live = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [attachment.id, isImage])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-label={attachment.name}>
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="viewer">
        <header className="viewer__bar">
          <span className="viewer__name">{attachment.name}</span>
          <span className="viewer__meta">{formatBytes(attachment.size)}</span>
          <div className="viewer__actions">
            <a
              className="ghost"
              href={`/api/files/${encodeURIComponent(attachment.id)}`}
              target="_blank"
              rel="noreferrer"
            >
              Yeni sekmede aç
            </a>
            <a
              className="ghost"
              href={`/api/files/${encodeURIComponent(attachment.id)}`}
              download={attachment.name}
            >
              İndir
            </a>
            <button
              type="button"
              className="ghost"
              disabled={ocrBusy}
              onClick={() => {
                setOcrBusy(true)
                setOcrError('')
                void extractAttachmentText(attachment.id)
                  .then((text) => setOcr(text))
                  .catch((cause) =>
                    setOcrError(
                      cause instanceof Error
                        ? cause.message
                        : 'Metin çıkarılamadı.',
                    ),
                  )
                  .finally(() => setOcrBusy(false))
              }}
            >
              {ocrBusy ? 'Okunuyor…' : 'Metni çıkar'}
            </button>
            <button className="ghost" onClick={onClose}>
              Kapat
            </button>
          </div>
        </header>
        <div className="viewer__body">
          {isImage ? (
            <img
              className="viewer__image"
              src={`/api/files/${encodeURIComponent(attachment.id)}`}
              alt={attachment.name}
            />
          ) : url ? (
            <iframe className="viewer__frame" src={url} title={attachment.name} />
          ) : (
            <p className="viewer__empty">PDF hazırlanıyor…</p>
          )}
          {(ocr || ocrError) && (
            <div className="viewer__ocr">
              <div className="viewer__ocr-head">
                <strong>Çıkarılan metin</strong>
                {ocr && onInsertText && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      onInsertText(ocr)
                      onClose()
                    }}
                  >
                    Nota ekle
                  </button>
                )}
              </div>
              {ocrError ? (
                <p className="ai-error">{ocrError}</p>
              ) : (
                <pre className="viewer__ocr-text">{ocr}</pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Settings → Depolama: total bytes, attachment count and orphan cleanup. */
export function StorageSettings() {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState(false)
  /** The attachment the owner just asked to remove, awaiting a second click. */
  const [pendingId, setPendingId] = useState('')

  const load = async () => {
    setError('')
    try {
      setInfo(await api<StorageInfo>('/api/storage'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Depolama okunamadı.')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const remove = async (id: string) => {
    setBusy(true)
    setError('')
    try {
      await api(`/api/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' })
      setPendingId('')
      setNotice('Ek silindi, yer açıldı.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ek silinemedi.')
    } finally {
      setBusy(false)
    }
  }

  const purge = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await api<{ removed: number; bytes: number }>(
        '/api/attachments/orphans',
        { method: 'DELETE' },
      )
      setConfirming(false)
      setNotice(
        result.removed
          ? `${result.removed} kullanılmayan ek silindi (${formatBytes(
              result.bytes,
            )} boşaldı).`
          : 'Silinecek kullanılmayan ek yok.',
      )
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Temizlik yapılamadı.')
    } finally {
      setBusy(false)
    }
  }

  const percent =
    info && info.limitBytes > 0
      ? Math.round((info.bytes / info.limitBytes) * 100)
      : 0

  return (
    <section className="setting">
      <h3>Depolama</h3>
      {!info && !error && (
        <p className="setting__hint">Depolama bilgisi yükleniyor…</p>
      )}
      {error && <p className="alert alert--inline">{error}</p>}
      {info && (
        <>
          <div className="storage">
            <strong>
              {formatBytes(info.bytes)} / {formatBytes(info.limitBytes)}
            </strong>
            <span>
              {info.count} ek · %{percent}
            </span>
          </div>
          {percent >= 80 && (
            <div className="storage-alert" role="status">
              <strong>Depolama doluyor: %{percent}</strong>
              <p className="setting__hint">
                {formatBytes(Math.max(0, info.limitBytes - info.bytes))} boş yer
                kaldı. Sınır dolduğunda yeni ek yüklenemez. Aşağıdaki en büyük
                dosyaları silerek yer açabilirsin; bir dosyayı silmek notu
                silmez, yalnızca o nottaki eki kaldırır.
              </p>
              {info.largest.length > 0 ? (
                <ul className="storage-list">
                  {info.largest.map((item) => (
                    <li className="storage-list__row" key={item.id}>
                      <span className="storage-list__info">
                        <strong>{item.name}</strong>
                        <small>
                          {formatBytes(item.size)} ·{' '}
                          {item.noteDeleted
                            ? 'Çöpteki not'
                            : item.noteTitle || 'Başlıksız not'}
                        </small>
                      </span>
                      {pendingId === item.id ? (
                        <span className="storage-list__confirm">
                          <button
                            type="button"
                            className="danger"
                            disabled={busy}
                            onClick={() => void remove(item.id)}
                          >
                            {busy ? 'Siliniyor…' : 'Sil'}
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            disabled={busy}
                            onClick={() => setPendingId('')}
                          >
                            Vazgeç
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="link"
                          onClick={() => setPendingId(item.id)}
                        >
                          Sil
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="setting__hint">Silinecek ek bulunamadı.</p>
              )}
            </div>
          )}
          <p className="setting__hint">
            Görseller yüklenmeden önce tarayıcıda en fazla 2000 piksel ve WebP
            olacak şekilde küçültülür; bu hem yüklemeyi hem notun açılışını
            hızlandırır. PDF'ler olduğu gibi saklanır.
          </p>
          <div className="setting__row">
            <span>Kullanılmayan ekler</span>
            <strong>
              {info.orphans.count} · {formatBytes(info.orphans.bytes)}
            </strong>
          </div>
          <p className="setting__hint">
            Notu çöpe taşınmış ya da 10 dakikadır hiçbir notla eşleşmeyen
            dosyalar. Temizlik bunları dosya deposundan da siler.
          </p>
          {confirming ? (
            <div className="setting__actions">
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => void purge()}
              >
                {busy ? 'Siliniyor…' : `Evet, ${info.orphans.count} eki sil`}
              </button>
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Vazgeç
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ghost"
              disabled={!info.orphans.count || busy}
              onClick={() => setConfirming(true)}
            >
              Kullanılmayanları temizle
            </button>
          )}
          {notice && <p className="setting__hint">{notice}</p>}
        </>
      )}
    </section>
  )
}

export function AttachmentStrip({
  attachments,
  onInsert,
  onInsertText,
  onDelete,
}: {
  attachments: Attachment[]
  onInsert: (attachment: Attachment) => void
  onInsertText?: (text: string) => void
  onDelete: (attachment: Attachment) => void
}) {
  const [viewing, setViewing] = useState<Attachment | null>(null)
  if (!attachments.length) return null

  return (
    <section className="attachments" aria-label="Ekler">
      <div className="attachments__head">
        <span>Ekler</span>
        <span>{attachments.length}</span>
      </div>
      <ul className="attachments__list">
        {attachments.map((attachment) => {
          const isImage = attachment.mime.startsWith('image/')
          return (
            <li className="attachment" key={attachment.id}>
              <button
                type="button"
                className="attachment__preview"
                onClick={() =>
                  isImage ? onInsert(attachment) : setViewing(attachment)
                }
                title={isImage ? 'Nota ekle' : 'PDF görüntüle'}
              >
                {isImage ? (
                  <img
                    src={`/api/files/${encodeURIComponent(attachment.id)}`}
                    alt={attachment.name}
                    loading="lazy"
                  />
                ) : (
                  <>
                    <span className="pdf-badge">PDF</span>
                    <span className="attachment__name">{attachment.name}</span>
                  </>
                )}
              </button>
              <div className="attachment__actions">
                {isImage && <button onClick={() => onInsert(attachment)}>Ekle</button>}
                <button onClick={() => setViewing(attachment)}>Aç</button>
                <a
                  href={`/api/files/${encodeURIComponent(attachment.id)}`}
                  download={attachment.name}
                >
                  İndir
                </a>
                <button className="danger" onClick={() => void onDelete(attachment)}>
                  Sil
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      {viewing && (
        <FileViewer
          attachment={viewing}
          onInsertText={onInsertText}
          onClose={() => setViewing(null)}
        />
      )}
    </section>
  )
}
