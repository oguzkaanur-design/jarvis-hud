import type { AuthUser } from '../../../shared/types'
import { formatterFor } from '../clock'

export const SPRING = {
  type: 'spring',
  stiffness: 150,
  damping: 20,
  mass: 0.9,
} as const

export const RISE = {
  type: 'spring',
  stiffness: 120,
  damping: 18,
  mass: 0.9,
} as const

/** Hour / minute / second in the chosen city, whatever the system zone is. */
export function zoneParts(
  date: Date,
  tz: string,
): {
  hour: number
  minute: string
  second: string
} {
  const parts = formatterFor('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '00'
  return {
    hour: Number(pick('hour')),
    minute: pick('minute'),
    second: pick('second'),
  }
}

export function firstName(user: AuthUser): string {
  const raw = (user.name || user.email.split('@')[0] || 'Gezgin').trim()
  const word = raw.split(/[\s._-]+/)[0] || 'Gezgin'
  // A handle like "gezginler78" should greet as "Gezginler".
  const clean = word.replace(/\d+$/, '') || word
  return clean.charAt(0).toLocaleUpperCase('tr-TR') + clean.slice(1)
}

export function greetingFor(hour: number): string {
  if (hour < 6) return 'İyi geceler'
  if (hour < 12) return 'Günaydın'
  if (hour < 18) return 'İyi günler'
  return 'İyi akşamlar'
}

export const two = (value: number) => String(value).padStart(2, '0')
