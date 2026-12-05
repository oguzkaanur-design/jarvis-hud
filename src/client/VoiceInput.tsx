import { useEffect, useRef, useState } from 'react'
import { transcribeAudio } from './ai'
import { nativeBridge } from './native'

const MAX_SECONDS = 300

function clock(total: number): string {
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Turns the base64 clip from the Android shell into an uploadable blob. */
function base64Blob(data: string, type: string): Blob {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type })
}

/**
 * Records a voice note, sends it to the Worker (Groq Whisper) and lets the
 * owner fix the transcript before inserting it into the note. Inside the APK
 * the phone's own recorder is used: WebView grants the mic permission on some
 * phones but still never starts an audio source.
 */
export function VoiceInputModal({
  onInsert,
  onDictate,
  onClose,
}: {
  onInsert: (text: string) => void
  /** Starts the phone's own recognizer; absent outside the 2.6.0+ APK. */
  onDictate?: () => void
  onClose: () => void
}) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'busy' | 'done'>(
    'idle',
  )
  /** The 2.6.0+ shell answers whether the phone has a recognizer. */
  const [nativeDictation] = useState(() => {
    const bridge = nativeBridge()
    return Boolean(bridge?.startDictation) &&
      bridge?.dictationAvailable?.() !== false
  })
  const [seconds, setSeconds] = useState(0)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const secondsRef = useRef(0)
  /** True while the APK's own recorder owns the microphone. */
  const nativeRecording = useRef(false)
  const waitingForGrant = useRef<(() => void) | null>(null)

  const cleanup = () => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    if (waitingForGrant.current) {
      window.removeEventListener('murekkep:mic-granted', waitingForGrant.current)
      waitingForGrant.current = null
    }
    if (nativeRecording.current) {
      nativeRecording.current = false
      nativeBridge()?.cancelVoiceRecording?.()
    }
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    recorder.current = null
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && phase !== 'recording' && phase !== 'busy')
        onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, onClose])

  /**
   * The recorder and its timer live in refs, so unmount is the only moment they
   * may be released. Tying cleanup to `phase` killed the interval and cancelled
   * the phone's recording the instant recording began: the clock stayed at
   * 0:00 and no audio ever reached the transcriber.
   */
  useEffect(() => () => cleanup(), [])

  const finish = async (blob: Blob, name?: string) => {
    setPhase('busy')
    setError('')
    try {
      const result = await transcribeAudio(blob, name)
      setText(result)
      setPhase('done')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ses yazıya çevrilemedi.')
      setPhase('idle')
    }
  }

  /** A broken recorder must release the mic before the recognizer starts. */
  const switchToDictation = () => {
    if (recorder.current) {
      recorder.current.onstop = null
      if (recorder.current.state === 'recording') recorder.current.stop()
    }
    cleanup()
    setPhase('idle')
    onDictate?.()
  }

  const stop = () => {
    if (nativeRecording.current) {
      nativeRecording.current = false
      if (timer.current) clearInterval(timer.current)
      timer.current = null
      const result = nativeBridge()?.stopVoiceRecording?.() ?? ''
      if (!result || result.startsWith('error:')) {
        setError(
          result === 'error:short'
            ? 'Kayıt çok kısa; biraz daha konuş.'
            : 'Kayıt alınamadı; tekrar dene.',
        )
        setPhase('idle')
        return
      }
      let blob: Blob
      try {
        blob = base64Blob(result, 'audio/mp4')
      } catch {
        setError('Kayıt okunamadı; tekrar dene.')
        setPhase('idle')
        return
      }
      if (blob.size < 1000) {
        setError('Kayıt çok kısa; biraz daha konuş.')
        setPhase('idle')
        return
      }
      void finish(blob, 'kayit.m4a')
      return
    }
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }

  const start = async () => {
    setError('')
    setText('')
    setSeconds(0)
    secondsRef.current = 0

    const bridge = nativeBridge()
    if (bridge?.startVoiceRecording && bridge?.stopVoiceRecording) {
      const status = bridge.startVoiceRecording()
      if (status === 'permission') {
        setError(
          'Mikrofon izni gerekiyor. Android’in izin penceresini açtım; izin verdikten sonra kayıt kendiliğinden başlar.',
        )
        const retry = () => {
          window.removeEventListener('murekkep:mic-granted', retry)
          waitingForGrant.current = null
          void start()
        }
        waitingForGrant.current = retry
        window.addEventListener('murekkep:mic-granted', retry)
        bridge.requestMicrophone?.()
        return
      }
      if (status !== 'ok') {
        setError(`Mikrofon başlatılamadı (${status.replace(/^error:/, '')}).`)
        return
      }
      nativeRecording.current = true
      setPhase('recording')
      timer.current = setInterval(() => {
        secondsRef.current += 1
        setSeconds(secondsRef.current)
        if (secondsRef.current >= MAX_SECONDS) stop()
      }, 1000)
      return
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Bu tarayıcı ses kaydını desteklemiyor.')
      return
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.current = media
      const preferred = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ].find((mime) => MediaRecorder.isTypeSupported(mime))
      const next = new MediaRecorder(
        media,
        preferred ? { mimeType: preferred } : undefined,
      )
      recorder.current = next
      chunks.current = []
      next.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.current.push(event.data)
      }
      next.onstop = () => {
        const blob = new Blob(chunks.current, {
          type: next.mimeType || 'audio/webm',
        })
        cleanup()
        if (blob.size < 1000) {
          setError('Kayıt çok kısa; biraz daha konuş.')
          setPhase('idle')
          return
        }
        void finish(blob)
      }
      next.start(1000)
      setPhase('recording')
      timer.current = setInterval(() => {
        secondsRef.current += 1
        setSeconds(secondsRef.current)
        if (secondsRef.current >= MAX_SECONDS) stop()
      }, 1000)
    } catch (cause) {
      cleanup()
      const name = cause instanceof DOMException ? cause.name : ''
      const inApp = Boolean(nativeBridge())
      setError(
        name === 'NotAllowedError'
          ? inApp
            ? 'Mikrofon izni verilmedi. Telefon Ayarları → Uygulamalar → Jarvis → İzinler → Mikrofon’dan açabilirsin.'
            : 'Mikrofon izni verilmedi. Tarayıcı adres çubuğundaki kilit simgesinden izin ver.'
          : `Mikrofon açılamadı${name ? ` (${name})` : ''}.`,
      )
    }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Sesle yaz">
      <button className="modal__scrim" aria-label="Kapat" onClick={onClose} />
      <div className="modal__card voice">
        <header className="modal__head">
          <h2>Sesle yaz</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Kapat">
            ×
          </button>
        </header>
        <div className="modal__body">
          {phase === 'idle' && (
            <>
              <p className="ai-note">
                Mikrofonla konuş; kayıt Groq Whisper ile yazıya çevrilir. En
                fazla 5 dakika. Metni göndermeden önce düzeltebilirsin.
              </p>
              {onDictate && nativeDictation && (
                <div className="voice__native">
                  <p className="ai-note">
                    <strong>Kayıt açılmazsa:</strong> telefonun kendi konuşma
                    tanıması, sen konuşurken metni doğrudan notun içine yazar.
                    Cihazın dil paketi yüklüyse internet olmadan da çalışır.
                  </p>
                  <button
                    type="button"
                    className="ghost"
                    onClick={onDictate}
                  >
                    Telefonla sesle yaz
                  </button>
                </div>
              )}
            </>
          )}
          {phase === 'recording' && (
            <div className="voice__live">
              <span className="voice__dot" aria-hidden="true" />
              <strong>Dinliyorum…</strong>
              <span>{clock(seconds)} / {clock(MAX_SECONDS)}</span>
            </div>
          )}
          {phase === 'busy' && <p className="ai-note">Yazıya çevriliyor…</p>}
          {error && (
            <div className="voice__error">
              <p className="ai-error">{error}</p>
              {nativeBridge()?.openAppSettings && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => nativeBridge()?.openAppSettings?.()}
                >
                  Uygulama ayarlarını aç
                </button>
              )}
            </div>
          )}

          {phase === 'done' ? (
            <>
              <textarea
                className="voice__text"
                value={text}
                rows={7}
                onChange={(event) => setText(event.target.value)}
                aria-label="Çözümlenen metin"
              />
              <div className="voice__actions">
                <button type="button" className="ghost" onClick={() => setPhase('idle')}>
                  Yeniden kaydet
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!text.trim()}
                  onClick={() => {
                    onInsert(text.trim())
                    onClose()
                  }}
                >
                  Nota ekle
                </button>
              </div>
            </>
          ) : (
            <div className="voice__actions">
              {phase === 'recording' ? (
                <>
                  {nativeDictation && onDictate && (
                    <button
                      type="button"
                      className="ghost"
                      title="Kayıt ilerlemiyorsa telefonun konuşma tanımasına geç"
                      onClick={switchToDictation}
                    >
                      Telefonla yaz
                    </button>
                  )}
                  <button type="button" className="primary" onClick={stop}>
                    Durdur ve yazıya çevir
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={phase === 'busy'}
                  onClick={() => void start()}
                >
                  Kaydı başlat
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
