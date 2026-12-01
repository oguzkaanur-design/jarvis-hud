import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment, Note } from '../shared/types'
import { api } from './api'
import { buildBatchPdf, filterNotesByDay, type BatchEntry } from './batchPdf'
import { downloadBlob, stampFilename } from './export'
import { inkToDataUrl } from './ink'
import type { NoteSpacing } from './noteSpacing'

const nameOf = (note: Note) => note.title.trim() || 'Başlıksız not'

/** Notebook or selection → one PDF with cover, contents and page numbers. */
export function BatchPrintModal({
  notes,
  title: initialTitle,
  lineSpacing = 'normal',
  onClose,
  onToast,
}: {
  notes: Note[]
  title: string
  /** The note line-spacing preset; the collection reads like the editor. */
  lineSpacing?: NoteSpacing
  onClose: () => void
  onToast: (message: string) => void
}) {
  const [title, setTitle] = useState(initialTitle)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [cover, setCover] = useState(true)
  const [contents, setContents] = useState(true)
  const [pageNumbers, setPageNumbers] = useState(true)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  const filtered = useMemo(
    () => filterNotesByDay(notes, from, to),
    [notes, from, to],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const makePdf = async (): Promise<Blob> => {
    const entries: BatchEntry[] = []
    for (let index = 0; index < filtered.length; index += 1) {
      const note = filtered[index]!
      setProgress(`${index + 1}/${filtered.length} · ${nameOf(note)}`)
      let attachments: Attachment[] = []
      try {
        const data = await api<{ attachments: Attachment[] }>(
          `/api/attachments?noteId=${encodeURIComponent(note.id)}`,
        )
        attachments = data.attachments
      } catch {
        // A missing attachment list must not stop the text export.
      }
      entries.push({
        note,
        attachments,
        ink: note.ink.length ? inkToDataUrl(note.ink) : undefined,
      })
    }
    setProgress('PDF birleştiriliyor…')
    const basePx =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          '--editor-size',
        ),
      ) || 15.5
    return buildBatchPdf(
      entries,
      {
        title,
        cover,
        contents,
        pageNumbers,
        from,
        to,
        spacing: lineSpacing,
        basePx,
      },
      (done, total) => setProgress(`${done}/${total} not hazırlandı…`),
    )
  }

  const download = async () => {
    if (busy || !filtered.length) return
    setBusy(true)
    setError('')
    try {
      const blob = await makePdf()
      downloadBlob(
        stampFilename(title.trim() || 'murekkep-koleksiyon', 'pdf'),
        blob,
      )
      onToast(`${filtered.length} not tek PDF olarak indirildi`)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'PDF oluşturulamadı.')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const openForPrint = async () => {
    if (busy || !filtered.length) return
    setBusy(true)
    setError('')
    try {
      const blob = await makePdf()
      const url = URL.createObjectURL(blob)
      const opened = window.open(url, '_blank')
      if (!opened) {
        onToast('Yazdırma penceresi engellendi; PDF indirip yazdırabilirsin.')
      } else {
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'PDF oluşturulamadı.')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return createPortal(
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Toplu PDF"
    >
      <button
        className="modal__scrim"
        aria-label="Kapat"
        onClick={() => {
          if (!busy) onClose()
        }}
      />
      <div className="modal__card">
        <div className="modal__head">
          <h2>Toplu PDF</h2>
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
          <div className="batch-print">
            <label className="batch-print__title">
              Başlık
              <input
                value={title}
                maxLength={80}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Koleksiyon başlığı"
              />
            </label>

            <div className="batch-print__dates">
              <label>
                Başlangıç
                <input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label>
                Bitiş
                <input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
            </div>

            <p className="setting__hint">
              Not tarihi (oluşturulma) aralığa göre süzülür; boş bırakılırsa
              hepsi girer. Notlar eskiden yeniye sıralanır.
            </p>

            <div className="batch-print__count">
              <strong>{filtered.length}</strong>
              <span>
                {notes.length === filtered.length
                  ? 'not seçildi'
                  : `${notes.length} nottan seçildi`}
              </span>
            </div>
            {!filtered.length && (
              <p className="alert alert--inline">
                Seçilen tarih aralığında not yok.
              </p>
            )}

            <div className="batch-print__toggles">
              <label>
                <input
                  type="checkbox"
                  checked={cover}
                  onChange={(event) => setCover(event.target.checked)}
                />
                Kapak sayfası
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={contents}
                  onChange={(event) => setContents(event.target.checked)}
                />
                İçindekiler (sayfa numaralı)
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={pageNumbers}
                  onChange={(event) => setPageNumbers(event.target.checked)}
                />
                Sayfa numarası
              </label>
            </div>

            {filtered.length > 0 && !busy && (
              <ol className="batch-print__preview">
                {filtered.slice(0, 6).map((note) => (
                  <li key={note.id}>
                    <span>{nameOf(note)}</span>
                    <small>
                      {new Date(note.createdAt).toLocaleDateString('tr-TR', {
                        day: 'numeric',
                        month: 'long',
                      })}
                    </small>
                  </li>
                ))}
                {filtered.length > 6 && (
                  <li className="batch-print__more">
                    +{filtered.length - 6} not daha
                  </li>
                )}
              </ol>
            )}

            {progress && (
              <p className="setting__hint" aria-live="polite">
                {progress}
              </p>
            )}
            {error && <p className="alert alert--inline">{error}</p>}

            <div className="setting__actions">
              <button
                type="button"
                className="primary"
                disabled={busy || !filtered.length}
                onClick={() => void download()}
              >
                {busy ? 'Hazırlanıyor…' : 'PDF indir'}
              </button>
              <button
                type="button"
                className="ghost"
                disabled={busy || !filtered.length}
                onClick={() => void openForPrint()}
              >
                Yazdır
              </button>
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={onClose}
              >
                Vazgeç
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
