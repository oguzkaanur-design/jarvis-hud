import type { Note } from '../shared/types'
import { nativeBridge } from './native'

/** A reminder is kept on the phone that set it; it does not sync. */
export type NoteReminder = {
  /** The note id doubles as the native alarm id and the browser timer key. */
  id: string
  at: number
  title: string
  body: string
  /** Rings with the phone's alarm sound instead of a plain notification. */
  alarm: boolean
}

/** A new time chosen from a notification's “10 dk ertele” action. */
export type NativeReminderSnooze = {
  id: string
  at: number
}

const KEY = 'murekkep.reminders.v1'
export const REMINDERS_CHANGED = 'murekkep:reminders'

function read(): NoteReminder[] {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((value) => {
      const item = value as Partial<NoteReminder>
      if (
        typeof item.id !== 'string' ||
        typeof item.at !== 'number' ||
        !Number.isFinite(item.at)
      )
        return []
      return [
        {
          id: item.id,
          at: item.at,
          title: typeof item.title === 'string' ? item.title : '',
          body: typeof item.body === 'string' ? item.body : '',
          alarm: item.alarm === true,
        },
      ]
    })
  } catch {
    return []
  }
}

function save(list: NoteReminder[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // Storage may be unavailable; the native list already has the reminder.
  }
}

/** Reads the small hand-off written by the Android snooze action. */
export function parseNativeSnoozes(raw: string): NativeReminderSnooze[] {
  if (typeof raw !== 'string') return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((value) => {
      const item = value as Partial<NativeReminderSnooze>
      if (
        typeof item.id !== 'string' ||
        item.id.length < 1 ||
        item.id.length > 64 ||
        typeof item.at !== 'number' ||
        !Number.isFinite(item.at) ||
        item.at <= 0
      )
        return []
      return [{ id: item.id, at: item.at }]
    })
  } catch {
    return []
  }
}

/**
 * Applies the snoozes performed from Android notifications. Only a reminder
 * that was already due is moved: a future reminder is a newer choice and must
 * not be overwritten by an old undo-friendly notification action.
 */
export function mergeNativeSnoozes(
  list: NoteReminder[],
  raw: string,
  now = Date.now(),
): NoteReminder[] {
  const snoozes = new Map<string, number>()
  for (const item of parseNativeSnoozes(raw)) {
    if (item.at > now) snoozes.set(item.id, item.at)
  }
  if (snoozes.size === 0) return list

  let changed = false
  const next = list.map((reminder) => {
    if (reminder.at > now) return reminder
    const at = snoozes.get(reminder.id)
    if (at === undefined || at <= reminder.at) return reminder
    changed = true
    return { ...reminder, at }
  })
  return changed ? next : list
}

/** Body preview for the notification; strips editor markup. */
function excerpt(note: Note): string {
  const text = note.body
    .replace(/<[^>]*>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.slice(0, 170)
}

function content(note: Note): { title: string; body: string } {
  return {
    title: note.title.trim() || 'Başlıksız not',
    body: excerpt(note) || 'Notu açmak için dokun.',
  }
}

/** True only inside the Android shell, where alarms can wake the phone. */
export function nativeReminders(): boolean {
  return typeof nativeBridge()?.syncReminders === 'function'
}

/**
 * The note reminder menu used to be Android-only. A PWA can show a local
 * notification while it is open, so the same editor entry is useful there;
 * the calendar subscription covers tasks when the app is closed.
 */
export function remindersAvailable(): boolean {
  if (nativeReminders()) return true
  return typeof window !== 'undefined' && typeof Notification !== 'undefined'
}

export function reminderFor(noteId: string): NoteReminder | undefined {
  return read().find(
    (item) => item.id === noteId && item.at > Date.now(),
  )
}

export function reminderLabel(at: number): string {
  return new Date(at).toLocaleString('tr-TR', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function setReminder(note: Note, at: number, alarm = false): void {
  const list = read().filter((item) => item.id !== note.id)
  list.push({ id: note.id, at, alarm, ...content(note) })
  save(list)
  window.dispatchEvent(new Event(REMINDERS_CHANGED))
  syncNativeReminders()
}

export function clearReminder(noteId: string): void {
  save(read().filter((item) => item.id !== noteId))
  nativeBridge()?.cancelReminder?.(noteId)
  window.dispatchEvent(new Event(REMINDERS_CHANGED))
  syncNativeReminders()
}

/* --------------------------- browser notifications ------------------------ */

let browserFingerprint = ''
const browserTimers = new Map<string, number>()

function clearBrowserTimers(): void {
  for (const timer of browserTimers.values()) window.clearTimeout(timer)
  browserTimers.clear()
}

function notificationUrl(noteId: string): string {
  return `${window.location.origin}/?open=${encodeURIComponent(noteId)}`
}

async function showBrowserNotification(
  reminder: NoteReminder,
): Promise<void> {
  const title = reminder.title.trim() || 'Jarvis'
  const options = {
    body: reminder.body,
    tag: `murekkep-${reminder.id}`,
    data: { url: notificationUrl(reminder.id) },
  } as NotificationOptions & { data: { url: string } }

  if ('serviceWorker' in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      if (registration) {
        await registration.showNotification(title, options)
        return
      }
    } catch {
      // Fall back to a page-scoped notification below.
    }
  }

  try {
    const notification = new Notification(title, options)
    notification.onclick = () => {
      window.focus()
      window.location.assign(options.data.url)
    }
  } catch {
    // Notifications can be blocked by the browser despite the permission.
  }
}

/**
 * Browser timers are a best-effort reminder while the PWA is open. They are
 * deliberately re-created only when the reminder list changes, so typing in a
 * note does not cancel and re-arm notifications.
 */
function scheduleBrowserReminders(list: NoteReminder[]): void {
  if (nativeReminders()) {
    clearBrowserTimers()
    browserFingerprint = ''
    return
  }
  if (typeof Notification === 'undefined') {
    clearBrowserTimers()
    browserFingerprint = ''
    return
  }
  if (Notification.permission !== 'granted') {
    clearBrowserTimers()
    browserFingerprint = ''
    return
  }

  const now = Date.now()
  const upcoming = list.filter((reminder) => reminder.at > now)
  const fingerprint = upcoming
    .map((reminder) => `${reminder.id}:${reminder.at}`)
    .join('|')
  if (fingerprint === browserFingerprint) return

  clearBrowserTimers()
  browserFingerprint = fingerprint
  for (const reminder of upcoming) {
    const delay = reminder.at - now
    // Browsers cap timers around 24.8 days; the next app start re-arms them.
    if (delay > 2_147_000_000) continue
    const timer = window.setTimeout(() => {
      browserTimers.delete(reminder.id)
      browserFingerprint = ''
      void showBrowserNotification(reminder)
    }, delay)
    browserTimers.set(reminder.id, timer)
  }
}

export function requestReminderPermission(): void {
  const bridge = nativeBridge()
  if (bridge?.requestNotifications) {
    bridge.requestNotifications()
    return
  }
  if (typeof window === 'undefined' || typeof Notification === 'undefined')
    return
  if (Notification.permission === 'granted') {
    syncNativeReminders()
    return
  }
  if (
    Notification.permission === 'default' &&
    typeof Notification.requestPermission === 'function'
  ) {
    void Notification.requestPermission()
      .then(() => syncNativeReminders())
      .catch(() => undefined)
  }
}

let lastPayload = ''

/**
 * Keeps the native alarm list equal to the stored reminders and drops ones
 * whose note was trashed. In a browser it schedules local notifications while
 * the page is open. The notification content is a snapshot from the moment the
 * reminder was set: refreshing it from the live note on every keystroke would
 * cancel and re-arm every alarm while someone types.
 */
export function syncNativeReminders(notes?: Note[]): void {
  const bridge = nativeBridge()
  const now = Date.now()
  let current = read()
  const lookup = notes ? new Map(notes.map((note) => [note.id, note])) : null
  let changed = false

  // A notification action can move a reminder without opening the page. Take
  // that hand-off before the native list is replaced below, otherwise the old
  // (already due) local time would cancel the snooze.
  if (bridge?.takeReminderSnoozes) {
    try {
      const merged = mergeNativeSnoozes(
        current,
        bridge.takeReminderSnoozes(),
        now,
      )
      if (merged !== current) {
        current = merged
        save(current)
        window.dispatchEvent(new Event(REMINDERS_CHANGED))
      }
    } catch {
      // An older shell or a transient bridge error leaves the list untouched;
      // the native alarm itself still has the snoozed time.
    }
  }

  const next = current.flatMap((reminder) => {
    if (reminder.at <= now) {
      changed = true
      return []
    }
    if (!lookup) return [reminder]
    const note = lookup.get(reminder.id)
    // A note that has not reached this device yet keeps its reminder.
    if (!note) return [reminder]
    if (note.deleted) {
      changed = true
      return []
    }
    return [reminder]
  })

  if (changed) save(next)
  scheduleBrowserReminders(next)

  if (!bridge?.syncReminders) {
    lastPayload = ''
    return
  }
  const payload = JSON.stringify(
    [...next].sort((a, b) => a.id.localeCompare(b.id)),
  )
  if (payload === lastPayload) return
  try {
    bridge.syncReminders(payload)
    lastPayload = payload
  } catch {
    // The next sync (or the next app start) retries.
    lastPayload = ''
  }
}
