import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NoteVersion, NoteVersionSummary } from '../shared/types'
import { api } from './api'

type Props = {
  noteId: string
  onClose: () => void
  onRestore: (version: NoteVersion) => void
  onToast: (message: string) => void
}

const stamp = (value: number) =>
  new Date(value).toLocaleString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

/** Lists the server's snapshots for one note and restores the picked one. */
export function VersionHistoryModal({
  noteId,
  onClose,
  onRestore,
  onToast,
}: Props) {
  const [versions, setVersions] = useState<NoteVersionSummary[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void api<{ versions: NoteVersionSummary[] }>(
      `/api/notes/${encodeURIComponent(noteId)}/versions`,
    )
      .then((data) => {
        if (live) setVersions(data.versions)
      })
      .catch((cause) => {
        if (!live) return
        setError(
          cause instanceof Error ? cause.message : 'Sürümler yüklenemedi.',
        )
        setVersions([])
      })
    return () => {
      live = false
    }
  }, [noteId])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const restore = async (versionId: string) => {
    setBusy(versionId)
    setError('')
    try {
      const data = await api<{ version: NoteVersion }>(
        `/api/notes/${encodeURIComponent(noteId)}/versions/${encodeURIComponent(versionId)}`,
      )
      onRestore(data.version)
      onClose()
      onToast('Sürüm geri yüklendi')
    } catch (cause) {
      setBusy('')
      setError(
        cause instanceof Error ? cause.message : 'Sürüm geri yüklenemedi.',
      )
    }
  }

  return createPortal(
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Sürüm geçmişi"
    >
      <button
        type="button"
        className="modal__scrim"
        aria-label="Kapat"
        onClick={onClose}
      />
      <div className="modal__card">
        <div className="modal__head">
          <h2>Sürüm geçmişi</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Kapat"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="modal__body">
          {!versions && !error && (
            <p className="history__empty">Sürümler yükleniyor…</p>
          )}
          {error && <p className="history__error">{error}</p>}

          {versions?.length === 0 && !error && (
            <p className="history__empty">
              Henüz eski bir sürüm yok. Notu değiştirdikçe önceki hâli burada
              birikir (son 20 sürüm).
            </p>
          )}

          {versions && versions.length > 0 && (
            <ul className="history">
              {versions.map((version) => (
                <li key={version.id} className="history__item">
                  <div className="history__meta">
                    <strong>{stamp(version.createdAt)}</strong>
                    <span>Sürüm {version.rev}</span>
                  </div>
                  <p className="history__title">
                    {version.title.trim() || 'Başlıksız not'}
                  </p>
                  {version.excerpt && (
                    <p className="history__excerpt">{version.excerpt}</p>
                  )}
                  <div className="history__foot">
                    <small>
                      {version.words} kelime
                      {version.strokes ? ` · ${version.strokes} çizim` : ''}
                      {version.folder ? ` · ${version.folder}` : ''}
                    </small>
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy === version.id}
                      onClick={() => void restore(version.id)}
                    >
                      {busy === version.id ? 'Yükleniyor…' : 'Geri yükle'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="history__hint">
            Yazarken sürümler dakikada en fazla bir kez alınır. Geri yükleme
            mevcut hâli de geçmişe ekler; hiçbir şey kaybolmaz.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  )
}
