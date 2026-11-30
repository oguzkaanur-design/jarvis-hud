import { useCallback, useEffect, useState } from 'react'
import type {
  BackupOverview,
  BackupReport,
  BackupRestoreResult,
  BackupInfo,
} from '../shared/types'
import { api, postJson } from './api'

const stamp = (timestamp: number) =>
  new Date(timestamp).toLocaleString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

const size = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const KIND: Record<BackupInfo['kind'], string> = {
  auto: 'Otomatik',
  manual: 'Elle',
}

/** Weekly R2 snapshots, plus a rehearsal that proves one can be restored. */
export function BackupSettings() {
  const [overview, setOverview] = useState<BackupOverview | null>(null)
  const [report, setReport] = useState<BackupReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await api<BackupOverview>('/api/backups')
      setOverview(data)
      setError('')
    } catch (cause) {
      setError((cause as Error).message || 'Yedek durumu okunamadı.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const create = async () => {
    setBusy('create')
    setNotice('')
    try {
      await postJson('/api/backups', {})
      setReport(null)
      setConfirming(false)
      setNotice('Yeni yedek alındı.')
      await load()
    } catch (cause) {
      setError((cause as Error).message || 'Yedek oluşturulamadı.')
    } finally {
      setBusy('')
    }
  }

  const rehearse = async (id: string) => {
    setBusy(id)
    setReport(null)
    setConfirming(false)
    setNotice('')
    try {
      const data = await postJson<{ report: BackupReport }>(
        `/api/backups/${encodeURIComponent(id)}/verify`,
        {},
      )
      setReport(data.report)
      setError('')
    } catch (cause) {
      setError((cause as Error).message || 'Prova yapılamadı.')
    } finally {
      setBusy('')
    }
  }

  const restore = async () => {
    if (!report?.ok || busy !== '') return
    setBusy('restore')
    setNotice('')
    setError('')
    try {
      const data = await postJson<{ result: BackupRestoreResult }>(
        `/api/backups/${encodeURIComponent(report.backup.id)}/restore`,
        { confirm: true },
      )
      const result = data.result
      setNotice(
        `Geri yükleme tamam: ${result.notesRestored} not, ${result.notebooksRestored} defter yazıldı; ${result.notesKept + result.notebooksKept} daha yeni kayıt korundu.`,
      )
      setReport(null)
      setConfirming(false)
      // The open workspace reloads from the server so the restored notes show
      // immediately instead of waiting for the next poll.
      window.dispatchEvent(new Event('murekkep:restored'))
      await load()
    } catch (cause) {
      setError((cause as Error).message || 'Yedek geri yüklenemedi.')
    } finally {
      setBusy('')
    }
  }

  const latest = overview?.backups[0] ?? null

  return (
    <div className="backup-block">
      {loading && <p className="setting__hint">Yedek durumu okunuyor…</p>}
      {!loading && error && (
        <p className="setting__hint backup-block__error">{error}</p>
      )}

      {overview && (
        <>
          <p className="backup-block__status">
            {latest ? (
              <>
                <strong>Son yedek:</strong> {stamp(latest.createdAt)} ·{' '}
                {latest.noteCount} not · {size(latest.size)}
              </>
            ) : (
              'Sunucuda henüz yedek yok.'
            )}
          </p>
          <p className="setting__hint">
            {overview.weekly
              ? `Haftalık otomatik yedek açık; son ${overview.keep} sürüm R2'de saklanır.${
                  overview.nextDueAt
                    ? ` Sıradaki yedek ${stamp(overview.nextDueAt)}.`
                    : ''
                }`
              : 'Yedek deposu (R2) bu kurulumda bağlı değil.'}
          </p>
          {overview.weekly && overview.lastAttemptAt && (
            <p className="setting__hint">
              Son haftalık yedek denemesi: {stamp(overview.lastAttemptAt)}
            </p>
          )}

          {overview.weekly && (overview.overdue || overview.lastError) && (
            <div className="backup-report backup-report--warn" role="alert">
              <strong>
                {overview.overdue
                  ? 'Haftalık yedek gecikti.'
                  : 'Son haftalık yedek denemesi başarısız.'}
              </strong>
              {overview.overdue && (
                <p>
                  {latest
                    ? `Son başarılı yedek ${stamp(latest.createdAt)} tarihinde kaldı; yeni bir yedek bekleniyordu.`
                    : 'Henüz başarılı bir yedek yok.'}
                </p>
              )}
              {overview.lastError && (
                <p>
                  <strong>Hata:</strong> {overview.lastError}
                </p>
              )}
              {overview.lastAttemptAt && (
                <p>Son deneme: {stamp(overview.lastAttemptAt)}</p>
              )}
            </div>
          )}

          <div className="setting__actions">
            <button
              type="button"
              className="ghost"
              onClick={() => void create()}
              disabled={!overview.weekly || busy !== ''}
            >
              {busy === 'create' ? 'Yedekleniyor…' : 'Şimdi yedekle'}
            </button>
          </div>

          {notice && <p className="backup-block__ok">{notice}</p>}

          <p className="setting__hint">
            Yedekler notları, el yazısını, defterleri ve etiketleri taşır;{' '}
            <strong>eklerin dosya içeriği pakete girmez</strong>. Sunucudaki
            yedek sürümleri de eklerin yalnızca listesini tutar. Görselleri ve
            PDF'leri kaybetmemek için her notun ek panelinden tek tek
            indirebilirsin; geri yükleme sonrası ekleri yeniden yüklemen
            gerekir.
          </p>

          {overview.backups.length > 0 && (
            <ul className="backup-versions">
              {overview.backups.slice(0, 6).map((backup) => (
                <li key={backup.id}>
                  <span className="backup-versions__when">
                    {stamp(backup.createdAt)}
                  </span>
                  <em className={`backup-versions__kind backup-versions__kind--${backup.kind}`}>
                    {KIND[backup.kind]}
                  </em>
                  <span className="backup-versions__meta">
                    {backup.noteCount} not · {size(backup.size)}
                  </span>
                  <button
                    type="button"
                    className="link"
                    onClick={() => void rehearse(backup.id)}
                    disabled={busy !== ''}
                  >
                    {busy === backup.id ? 'Deneniyor…' : 'Prova'}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {report && (
            <div
              className={
                report.ok ? 'backup-report' : 'backup-report backup-report--warn'
              }
              role="status"
            >
              <strong>
                {report.ok
                  ? 'Prova tamam: yedek sağlam.'
                  : 'Prova uyarı verdi.'}
              </strong>
              <p className="setting__hint">
                {stamp(report.backup.createdAt)} tarihli sürüm incelendi.
              </p>
              <p>
                {report.counts.notes} not, {report.counts.notebooks} defter,{' '}
                {report.counts.attachments} ek kaydı bulundu. Geri yükleme{' '}
                {report.counts.notesWouldRestore} not ve{' '}
                {report.counts.notebooksWouldRestore} defteri ekler ya da
                günceller; {report.counts.notesKept} not ve{' '}
                {report.counts.notebooksKept} defter cihazdaki daha yeni hâliyle
                kalır.
              </p>
              <p>
                {report.checksumOk
                  ? 'SHA-256 özeti doğrulandı. '
                  : 'SHA-256 özeti tutmadı. '}
                Hiçbir şey yazılmadı; bu yalnızca bir provaydı.
              </p>
              {report.warnings.length > 0 && (
                <ul>
                  {report.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
              {report.ok &&
                (confirming ? (
                  <div className="backup-restore">
                    <p className="setting__hint">
                      Onaylarsan yedekteki daha yeni notlar ve defterler
                      yazılır. Cihazdaki daha yeni kayıtlar ve yedekte olmayan
                      her şey olduğu gibi kalır; hiçbir şey silinmez.
                    </p>
                    <div className="setting__actions">
                      <button
                        type="button"
                        className="ghost ghost--danger"
                        onClick={() => void restore()}
                        disabled={busy !== ''}
                      >
                        {busy === 'restore'
                          ? 'Geri yükleniyor…'
                          : 'Onayla ve geri yükle'}
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => setConfirming(false)}
                        disabled={busy !== ''}
                      >
                        Vazgeç
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="setting__actions">
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setConfirming(true)}
                      disabled={busy !== ''}
                    >
                      Bu sürümü geri yükle
                    </button>
                  </div>
                ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
