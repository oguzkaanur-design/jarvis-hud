/**
 * One clock for the whole cockpit.
 *
 * Building an `Intl.DateTimeFormat` is expensive — it compiles locale and zone
 * data — and the HUD used to build several of them on every tick, for every
 * city on screen. Two pieces fix that:
 *
 *   1. `formatterFor` memoises formatters by locale + options, so a running
 *      clock reuses the same object for the whole session.
 *   2. `useNow` is one second-ticker shared by every clock. Only one interval
 *      exists at a time, and it stops when the last clock unmounts.
 *
 * Nothing here reads app state; it only tells the time.
 */
import { useSyncExternalStore } from 'react'

const FORMATTERS = new Map<string, Intl.DateTimeFormat>()

function optionKey(options: Intl.DateTimeFormatOptions): string {
  return Object.entries(options)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => `${name}=${String(value)}`)
    .join(';')
}

/** Cached `Intl.DateTimeFormat`; safe to call from render. */
export function formatterFor(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}\u0001${optionKey(options)}`
  const cached = FORMATTERS.get(key)
  if (cached) return cached
  const created = new Intl.DateTimeFormat(locale, options)
  FORMATTERS.set(key, created)
  return created
}

/* ------------------------------- ticker ---------------------------------- */

let current = new Date()
const listeners = new Set<() => void>()
let ticker: ReturnType<typeof setInterval> | null = null

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (ticker === null) {
    // A clock that mounts mid-second should not show the time the previous
    // clock stopped at.
    current = new Date()
    ticker = setInterval(() => {
      current = new Date()
      for (const notify of listeners) notify()
    }, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && ticker !== null) {
      clearInterval(ticker)
      ticker = null
    }
  }
}

const snapshot = () => current

/** The shared "now", updated once per second for every clock on the HUD. */
export function useNow(): Date {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
