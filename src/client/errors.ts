/**
 * Client-side failure trail.
 *
 * A note app that breaks silently on one browser leaves the owner with nothing
 * to debug. Uncaught errors and rejected promises are posted to the Worker,
 * which stores them in D1 next to the account. The payload stays small, is
 * deduplicated per session and is capped so a render loop cannot flood it.
 */

const SESSION_LIMIT = 20
const seen = new Set<string>()
let sent = 0

const describe = (error: unknown): { message: string; detail: string } => {
  if (error instanceof Error)
    return { message: error.message, detail: error.stack ?? '' }
  if (typeof error === 'string') return { message: error, detail: '' }
  try {
    return { message: JSON.stringify(error), detail: '' }
  } catch {
    return { message: String(error), detail: '' }
  }
}

function send(kind: string, error: unknown): void {
  if (sent >= SESSION_LIMIT) return
  const { message, detail } = describe(error)
  const clean = (message || 'Bilinmeyen hata').slice(0, 300)
  const key = `${kind}:${clean}`
  if (seen.has(key)) return
  seen.add(key)
  sent += 1
  const body = JSON.stringify({
    kind,
    message: clean,
    detail: detail.slice(0, 3000),
    route: (window.location.pathname + window.location.hash).slice(0, 200),
  })
  try {
    void fetch('/api/errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'same-origin',
    }).catch(() => {})
  } catch {
    // Reporting must never raise an error of its own.
  }
}

/** Call once, before the app renders. */
export function installErrorReporting(): void {
  window.addEventListener('error', (event) => {
    send('error', event.error ?? event.message)
  })
  window.addEventListener('unhandledrejection', (event) => {
    send('rejection', event.reason)
  })
}
