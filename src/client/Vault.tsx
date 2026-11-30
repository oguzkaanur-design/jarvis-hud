import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from './api'
import { getSupabase } from './supabase'
import {
  VAULT_CHECK_TEXT,
  b64ToBytes,
  bytesToB64,
  decryptVaultText,
  deriveVaultKey,
  encryptVaultText,
} from './vaultCrypto'

/**
 * Locked notes live beside the normal notebook: the Worker only stores an
 * opaque AES-GCM blob, while the passphrase and the key stay in this tab.
 * These notes are deliberately excluded from search, AI and normal backups.
 */

type VaultRecord = { id: string; blob: string; updatedAt: number }
type VaultPayload = { salt: string | null; check: string | null; notes: VaultRecord[] }
type VaultNote = { id: string; title: string; body: string; updatedAt: number }

async function vaultToken(): Promise<string> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ApiError('Kasa için oturum açmalısın.', 401)
  return token
}

async function vaultApi<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await vaultToken()
  const response = await fetch(path, {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init?.headers ?? {}),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
    },
  })
  const payload = (await response.json().catch(() => null)) as {
    error?: string
  } | null
  if (!response.ok)
    throw new ApiError(payload?.error ?? 'Kasa isteği tamamlanamadı.', response.status)
  return payload as T
}

export function VaultModal({ onClose }: { onClose: () => void }) {
  const [phase, setPhase] = useState<'loading' | 'setup' | 'locked' | 'open'>(
    'loading',
  )
  const [salt, setSalt] = useState('')
  const [check, setCheck] = useState('')
  const [records, setRecords] = useState<VaultRecord[]>([])
  const [key, setKey] = useState<CryptoKey | null>(null)
  const [notes, setNotes] = useState<VaultNote[]>([])
  const [activeId, setActiveId] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const passRef = useRef<HTMLInputElement>(null)

  const active = useMemo(
    () => notes.find((note) => note.id === activeId) ?? null,
    [notes, activeId],
  )

  const decryptRecords = async (nextKey: CryptoKey, list: VaultRecord[]) => {
    const opened: VaultNote[] = []
    for (const record of list) {
      try {
        const parsed = JSON.parse(await decryptVaultText(nextKey, record.blob)) as {
          title?: unknown
          body?: unknown
        }
        opened.push({
          id: record.id,
          title: typeof parsed.title === 'string' ? parsed.title : '',
          body: typeof parsed.body === 'string' ? parsed.body : '',
          updatedAt: record.updatedAt,
        })
      } catch {
        // One damaged row must not lock the rest of the vault.
      }
    }
    return opened.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  useEffect(() => {
    let live = true
    void vaultApi<VaultPayload>('/api/vault')
      .then((payload) => {
        if (!live) return
        setSalt(payload.salt ?? '')
        setCheck(payload.check ?? '')
        setRecords(Array.isArray(payload.notes) ? payload.notes : [])
        setPhase(payload.salt ? 'locked' : 'setup')
      })
      .catch((cause) => {
        if (!live) return
        setError(cause instanceof Error ? cause.message : 'Kasa açılamadı.')
        setPhase('locked')
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (phase === 'setup' || phase === 'locked') passRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, busy, onClose])

  const setup = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (passphrase.length < 8) {
      setError('Şifre en az 8 karakter olmalı.')
      return
    }
    if (passphrase !== confirm) {
      setError('Şifreler eşleşmiyor.')
      return
    }
    if (!crypto.subtle) {
      setError('Bu tarayıcı şifreli kasayı desteklemiyor.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saltBytes = crypto.getRandomValues(new Uint8Array(16))
      const nextSalt = bytesToB64(saltBytes)
      const nextKey = await deriveVaultKey(passphrase, saltBytes)
      const nextCheck = await encryptVaultText(nextKey, VAULT_CHECK_TEXT)
      await vaultApi('/api/vault/setup', {
        method: 'PUT',
        body: JSON.stringify({ salt: nextSalt, check: nextCheck }),
      })
      setSalt(nextSalt)
      setCheck(nextCheck)
      setKey(nextKey)
      setNotes([])
      setPhase('open')
      setPassphrase('')
      setConfirm('')
      setNotice('Kasa hazır. Yeni bir kilitli not oluştur.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kasa kurulamadı.')
    } finally {
      setBusy(false)
    }
  }

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!salt || !check) {
      setError('Kasa anahtarı eksik.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const nextKey = await deriveVaultKey(passphrase, b64ToBytes(salt))
      const verified = await decryptVaultText(nextKey, check)
      if (verified !== VAULT_CHECK_TEXT) throw new Error('Şifre yanlış.')
      const opened = await decryptRecords(nextKey, records)
      setKey(nextKey)
      setNotes(opened)
      setActiveId(opened[0]?.id ?? '')
      setPhase('open')
      setPassphrase('')
      setNotice('')
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === 'Şifre yanlış.'
          ? cause.message
          : 'Kasa açılamadı; şifreyi kontrol et.',
      )
    } finally {
      setBusy(false)
    }
  }

  const newNote = () => {
    if (!key) return
    const now = Date.now()
    const note: VaultNote = {
      id: crypto.randomUUID(),
      title: '',
      body: '',
      updatedAt: now,
    }
    setNotes((list) => [note, ...list])
    setActiveId(note.id)
    setConfirmDelete(false)
    setNotice('Yeni not henüz kaydedilmedi; Kaydet’e bas.')
  }

  const save = async () => {
    if (!key || !active || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updatedAt = Date.now()
      const blob = await encryptVaultText(
        key,
        JSON.stringify({ title: active.title, body: active.body }),
      )
      await vaultApi(`/api/vault/notes/${encodeURIComponent(active.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ blob, updatedAt }),
      })
      setNotes((list) =>
        list
          .map((note) =>
            note.id === active.id ? { ...note, updatedAt } : note,
          )
          .sort((a, b) => b.updatedAt - a.updatedAt),
      )
      setRecords((list) => [
        { id: active.id, blob, updatedAt },
        ...list.filter((record) => record.id !== active.id),
      ])
      setNotice('Şifreli olarak kaydedildi.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kaydedilemedi.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!active || busy) return
    setBusy(true)
    setError('')
    try {
      await vaultApi(`/api/vault/notes/${encodeURIComponent(active.id)}`, {
        method: 'DELETE',
      })
      setNotes((list) => list.filter((note) => note.id !== active.id))
      setRecords((list) => list.filter((record) => record.id !== active.id))
      setActiveId('')
      setConfirmDelete(false)
      setNotice('Kilitli not silindi.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Silinemedi.')
    } finally {
      setBusy(false)
    }
  }

  const lock = () => {
    setKey(null)
    setNotes([])
    setActiveId('')
    setPassphrase('')
    setError('')
    setNotice('')
    setConfirmDelete(false)
    setPhase('locked')
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Kilitli notlar">
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card vault">
        <header className="modal__head">
          <h2>Kilitli notlar</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Kapat">
            ×
          </button>
        </header>

        {phase === 'loading' && (
          <div className="modal__body">
            <p className="ai-note">Kasa okunuyor…</p>
          </div>
        )}

        {(phase === 'setup' || phase === 'locked') && (
          <form
            className="modal__body vault__gate"
            onSubmit={phase === 'setup' ? (event) => void setup(event) : (event) => void unlock(event)}
          >
            <p className="ai-note">
              {phase === 'setup'
                ? 'Kilitli notlar için bir kasa şifresi belirle. Bu şifre sunucuya gitmez; kaybedersen notlar açılamaz.'
                : 'Kasayı açmak için şifreni gir. Şifre yalnızca bu sekmede bellekte tutulur.'}
            </p>
            <label>
              Kasa şifresi
              <input
                ref={passRef}
                type="password"
                value={passphrase}
                minLength={8}
                autoComplete={phase === 'setup' ? 'new-password' : 'current-password'}
                onChange={(event) => setPassphrase(event.target.value)}
              />
            </label>
            {phase === 'setup' && (
              <label>
                Şifreyi tekrar yaz
                <input
                  type="password"
                  value={confirm}
                  minLength={8}
                  autoComplete="new-password"
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </label>
            )}
            {error && <p className="ai-error">{error}</p>}
            <button className="primary" disabled={busy || passphrase.length < 8}>
              {busy
                ? 'Bekle…'
                : phase === 'setup'
                  ? 'Kasayı oluştur'
                  : 'Kasayı aç'}
            </button>
          </form>
        )}

        {phase === 'open' && key && (
          <div className="vault__open">
            <aside className="vault__list">
              <div className="vault__list-head">
                <button type="button" className="ghost" onClick={newNote}>
                  ＋ Yeni
                </button>
                <button type="button" className="ghost" onClick={lock}>
                  Kilitle
                </button>
              </div>
              {notes.length === 0 && (
                <p className="vault__empty">Henüz kilitli not yok.</p>
              )}
              {notes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  className={note.id === activeId ? 'vault__item is-active' : 'vault__item'}
                  onClick={() => {
                    setActiveId(note.id)
                    setConfirmDelete(false)
                    setNotice('')
                  }}
                >
                  <strong>{note.title.trim() || 'Kilitli not'}</strong>
                  <small>
                    {new Date(note.updatedAt).toLocaleDateString('tr-TR', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </small>
                </button>
              ))}
            </aside>
            <section className="vault__editor">
              {active ? (
                <>
                  <input
                    className="vault__title"
                    value={active.title}
                    placeholder="Başlıksız kilitli not"
                    maxLength={300}
                    onChange={(event) =>
                      setNotes((list) =>
                        list.map((note) =>
                          note.id === active.id
                            ? { ...note, title: event.target.value }
                            : note,
                        ),
                      )
                    }
                  />
                  <textarea
                    className="vault__body"
                    value={active.body}
                    placeholder="Bu not sunucuda yalnızca şifreli olarak durur…"
                    onChange={(event) =>
                      setNotes((list) =>
                        list.map((note) =>
                          note.id === active.id
                            ? { ...note, body: event.target.value }
                            : note,
                        ),
                      )
                    }
                  />
                  <div className="vault__actions">
                    {confirmDelete ? (
                      <>
                        <button
                          type="button"
                          className="danger"
                          disabled={busy}
                          onClick={() => void remove()}
                        >
                          Evet, sil
                        </button>
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => setConfirmDelete(false)}
                        >
                          Vazgeç
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => setConfirmDelete(true)}
                      >
                        Sil
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void save()}
                    >
                      {busy ? 'Kaydediliyor…' : 'Kaydet'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="vault__empty">
                  Bir not seç ya da yeni bir kilitli not oluştur.
                </p>
              )}
              {notice && <p className="setting__hint">{notice}</p>}
              {error && <p className="ai-error">{error}</p>}
            </section>
          </div>
        )}

        <p className="vault__foot">
          Uçtan uca şifreli: anahtar tarayıcıda türetilir, sunucu yalnızca
          şifreli veriyi görür. Bu notlar arama, AI ve normal yedeklemeye dahil
          edilmez.
        </p>
      </div>
    </div>
  )
}
