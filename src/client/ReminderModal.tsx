import { useEffect, useState } from 'react'
import type { Note } from '../shared/types'
import {
  clearReminder,
  nativeReminders,
  reminderFor,
  reminderLabel,
  remindersAvailable,
  requestReminderPermission,
  setReminder,
} from './reminders'

const pad = (value: number) => String(value).padStart(2, '0')

/** `datetime-local` wants a local, minute-precision value. */
function inputValue(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function tomorrowAt(hours: number): number {
  const date = new Date()
  date.setDate(date.getDate() + 1)
  date.setHours(hours, 0, 0, 0)
  return date.getTime()
}

/**
 * Sets one reminder per note. Android turns it into an AlarmManager alarm; the
 * PWA uses a local notification while it is open and points at the calendar
 * subscription for closed-app task reminders.
 */
export function ReminderModal({
  note,
  onToast,
  onClose,
}: {
  note: Note
  onToast: (message: string) => void
  onClose: () => void
}) {
  const existing = reminderFor(note.id)
  const native = nativeReminders()
  const [when, setWhen] = useState(() =>
    inputValue(existing?.at ?? Date.now() + 60 * 60 * 1000),
  )
  const [alarm, setAlarm] = useState(
    native ? existing?.alarm ?? false : false,
  )
  const [error, setError] = useState('')
  const canAskPermission = remindersAvailable()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const presets = [
    { label: '1 saat sonra', at: Date.now() + 60 * 60 * 1000 },
    { label: '3 saat sonra', at: Date.now() + 3 * 60 * 60 * 1000 },
    { label: 'Yarın 09:00', at: tomorrowAt(9) },
    { label: 'Yarın 20:00', at: tomorrowAt(20) },
  ]

  const save = () => {
    const at = new Date(when).getTime()
    if (!Number.isFinite(at)) {
      setError('Geçerli bir tarih ve saat seç.')
      return
    }
    if (at <= Date.now() + 30_000) {
      setError('Hatırlatıcı en az yarım dakika sonrası için kurulabilir.')
      return
    }
    setReminder(note, at, alarm)
    requestReminderPermission()
    onToast(
      `Hatırlatıcı kuruldu: ${reminderLabel(at)}${alarm ? ' · alarmlı' : ''}`,
    )
    onClose()
  }

  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Hatırlatıcı"
    >
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card reminder">
        <header className="modal__head">
          <h2>Hatırlatıcı</h2>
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
          <p className="ai-note">
            {native
              ? 'Saat gelince telefon bu notu bildirim olarak gösterir. Uygulama kapalı olsa da çalışır; bildirim yalnızca bu telefonda kurulur.'
              : 'Saat gelince uygulama açıksa bu notu bildirim olarak gösterir. PWA kapalıyken hatırlatmak için tarihli görevleri telefon takvimine abone et.'}
          </p>

          {existing && (
            <p className="reminder__current">
              {existing.alarm ? '⏰' : '🔔'} Mevcut hatırlatıcı:{' '}
              <strong>{reminderLabel(existing.at)}</strong>
              {existing.alarm ? ' · alarmlı' : ''}
            </p>
          )}

          <label className="reminder__when">
            <span>Ne zaman?</span>
            <input
              type="datetime-local"
              value={when}
              min={inputValue(Date.now())}
              onChange={(event) => {
                setWhen(event.target.value)
                setError('')
              }}
            />
          </label>

          <div className="reminder__presets" aria-label="Hızlı saat seçimi">
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="ghost"
                onClick={() => {
                  setWhen(inputValue(preset.at))
                  setError('')
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {native && (
            <label className="reminder__alarm">
              <input
                type="checkbox"
                checked={alarm}
                onChange={(event) => setAlarm(event.target.checked)}
              />
              <span>
                <strong>Alarm sesiyle çal</strong>
                <small>
                  Saat gelince telefonun alarm sesi çalar ve ekran uyanır;
                  “Kapat”a dokunana kadar susmaz.
                </small>
              </span>
            </label>
          )}

          {error && <p className="ai-error">{error}</p>}

          <div className="reminder__permission">
            <span>Bildirimler kapalıysa saatinde görünmez.</span>
            {canAskPermission && (
              <button
                type="button"
                className="ghost"
                onClick={() => requestReminderPermission()}
              >
                Bildirim iznini iste
              </button>
            )}
            {!native && (
              <span className="reminder__closed-hint">
                Kapalıyken hatırlatma: Görevler → Telefon takvimine abone ol.
              </span>
            )}
          </div>

          <div className="reminder__actions">
            {existing && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  clearReminder(note.id)
                  onToast('Hatırlatıcı kaldırıldı')
                  onClose()
                }}
              >
                Hatırlatıcıyı kaldır
              </button>
            )}
            <button type="button" className="ghost" onClick={onClose}>
              Vazgeç
            </button>
            <button type="button" className="primary" onClick={save}>
              Hatırlatıcı kur
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
