import { useState } from 'react'
import { postJson } from './api'

/** Settings → Güvenlik: the app has one account type, e-mail and password. */
export function SecuritySettings({ email }: { email: string }) {
  return (
    <div className="security">
      <div className="security__card">
        <strong>E-posta ve şifre</strong>
        <p className="setting__hint">
          {email || 'Hesabın'} ile giriş yapıyorsun. Şifreni yalnızca sen
          biliyorsun; Jarvis şifreyi görmez.
        </p>
      </div>
      <div className="security__card">
        <strong>Oturumlar</strong>
        <p className="setting__hint">
          Her cihazda aynı e-posta ve şifreyle giriş yaparsın. Bir cihazdaki
          oturumu kapatmak için o cihazda “Çıkış yap”a bas.
        </p>
      </div>
    </div>
  )
}

/**
 * Settings → Hesap: irreversible deletion. Typing the address is the only
 * confirmation left, because there is no password for the app to check.
 */
export function AccountDelete({
  email,
  onDeleted,
}: {
  email: string
  onDeleted: () => void
}) {
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (confirm.trim().toLowerCase() !== email.toLowerCase()) {
      setError('Onay için e-posta adresini tam olarak yazmalısın.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await postJson('/api/auth/account/delete', {})
      onDeleted()
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Hesap silinemedi. Tekrar dene.',
      )
      setBusy(false)
    }
  }

  return (
    <div className="security__card security__card--danger">
      <strong>Hesabı sil</strong>
      <p className="setting__hint">
        Hesabın, notların, el yazıların, eklerin, defterlerin ve yedeklerin
        kalıcı olarak silinir. Bu işlem geri alınamaz.
      </p>
      {open ? (
        <form onSubmit={submit} className="security__form">
          <input
            type="text"
            autoComplete="username"
            value={email}
            readOnly
            aria-label="Hesap e-postası"
          />
          <label>
            Onaylamak için e-posta adresini yaz
            <input
              type="text"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder={email}
              autoComplete="off"
              required
            />
          </label>
          {error && (
            <p role="alert" className="alert alert--inline">
              {error}
            </p>
          )}
          <div className="security__actions">
            <button className="danger" disabled={busy}>
              {busy ? 'Siliniyor…' : 'Hesabı kalıcı olarak sil'}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setOpen(false)
                setConfirm('')
                setError('')
              }}
            >
              Vazgeç
            </button>
          </div>
        </form>
      ) : (
        <button
          className="danger"
          type="button"
          onClick={() => setOpen(true)}
        >
          Hesabı sil
        </button>
      )}
    </div>
  )
}
