import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { FocusProfile } from './layout'

/**
 * A compact view switcher for the cockpit. It sits above the widget picker so
 * the profile is chosen before the cards it controls. Profiles only change the
 * visible set; the board keeps its positions and sizes.
 */
export function FocusProfiles({
  profiles,
  activeProfile,
  dirty,
  onApply,
  onCreate,
  onRename,
  onSave,
  onDelete,
}: {
  profiles: FocusProfile[]
  activeProfile?: string | null
  dirty: boolean
  onApply: (id: string | null) => void
  onCreate: (name: string) => string | null
  onRename: (id: string, name: string) => string | null
  onSave: () => void
  onDelete: () => void
}) {
  const [mode, setMode] = useState<'create' | 'rename' | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const active = profiles.find((profile) => profile.id === activeProfile)

  // Switching or deleting a view must not leave a rename/create form pointed
  // at a profile that is no longer selected.
  useEffect(() => {
    setMode(null)
    setDraft('')
    setError('')
  }, [activeProfile])

  const start = (next: 'create' | 'rename') => {
    setMode(next)
    setDraft(next === 'rename' && active ? active.name : '')
    setError('')
  }

  const close = () => {
    setMode(null)
    setDraft('')
    setError('')
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const name = draft.trim()
    if (!name) {
      setError('Profil adı gerekli.')
      return
    }
    const message =
      mode === 'rename' && active
        ? onRename(active.id, name)
        : onCreate(name)
    if (message) {
      setError(message)
      return
    }
    close()
  }

  return (
    <div className="hud-focus" aria-label="Odak profilleri">
      <span className="hud-focus__label">Odak</span>
      <div className="hud-focus__chips" role="group" aria-label="Odak profili seç">
        <button
          type="button"
          className="hud-focus__chip"
          aria-pressed={!active}
          onClick={() => onApply(null)}
        >
          Varsayılan
        </button>
        {profiles.map((profile) => (
          <button
            type="button"
            className="hud-focus__chip"
            aria-pressed={profile.id === activeProfile}
            key={profile.id}
            onClick={() => onApply(profile.id)}
          >
            {profile.name}
            {profile.id === activeProfile && dirty && (
              <span
                className="hud-focus__changed"
                aria-label="Kaydedilmemiş değişiklik"
                title="Kaydedilmemiş değişiklik"
              />
            )}
          </button>
        ))}
        <button
          type="button"
          className="hud-focus__new"
          title="Mevcut görünür kartlardan yeni bir profil oluştur"
          onClick={() => start('create')}
        >
          + Profil
        </button>
      </div>

      {active && (
        <div className="hud-focus__actions">
          <button
            type="button"
            className="hud-focus__save"
            disabled={!dirty}
            onClick={onSave}
            title={
              dirty
                ? 'Şu anki görünür kartları bu profile kaydet'
                : 'Profilde kaydedilmemiş değişiklik yok'
            }
          >
            Profile kaydet
          </button>
          <button type="button" onClick={() => start('rename')}>
            Yeniden adlandır
          </button>
          <button
            type="button"
            className="hud-focus__delete"
            onClick={onDelete}
          >
            Sil
          </button>
        </div>
      )}

      {mode && (
        <form className="hud-focus__form" onSubmit={submit}>
          <label>
            <span>{mode === 'rename' ? 'Profil adı' : 'Yeni profil adı'}</span>
            <input
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value)
                if (error) setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') close()
              }}
              placeholder="Örn. Çalışma"
              maxLength={28}
              autoFocus
              required
            />
          </label>
          <button type="submit" className="hud-focus__form-save">
            {mode === 'rename' ? 'Kaydet' : 'Oluştur'}
          </button>
          <button type="button" onClick={close}>
            Vazgeç
          </button>
          {error && (
            <p className="hud-focus__error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  )
}
