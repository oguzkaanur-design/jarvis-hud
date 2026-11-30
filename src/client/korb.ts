/**
 * Korb shopping list inside Jarvis.
 *
 * The full Korb Android app keeps its list in Room. The browser and the
 * standalone Jarvis APK have no Room database, so their fallback list lives in
 * the account preferences: the same JSON reaches every signed-in device and
 * stays available offline through the existing preference cache.
 */

export const KORB_MAX_ITEMS = 200
export const KORB_MAX_NAME = 120

export type KorbItem = {
  id: string
  name: string
  /** How many units to buy; the native Korb list calls this the quantity. */
  qty: number
  done: boolean
  createdAt: number
}

const cleanName = (value: unknown): string =>
  typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, KORB_MAX_NAME)
    : ''

const cleanQty = (value: unknown): number => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(99, Math.max(1, Math.round(parsed)))
}

const cleanTime = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : Date.now()

let fallbackId = 0

const newId = (): string => {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return uuid
  fallbackId += 1
  return `korb-${Date.now().toString(36)}-${fallbackId}`
}

/** Rejects malformed saved values instead of letting a corrupt row break prefs. */
export function normalizeKorbItems(value: unknown): KorbItem[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const items: KorbItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    const name = cleanName(row.name)
    if (!name) continue
    const id =
      typeof row.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(row.id)
        ? row.id
        : newId()
    if (seen.has(id)) continue
    seen.add(id)
    items.push({
      id,
      name,
      qty: cleanQty(row.qty),
      done: row.done === true,
      createdAt: cleanTime(row.createdAt),
    })
    if (items.length >= KORB_MAX_ITEMS) break
  }
  return items
}

const keyOf = (name: string): string => name.toLocaleLowerCase('tr-TR')

/**
 * Adds a product. Re-adding an existing name increments it and moves it back
 * to "to buy" instead of creating two identical rows.
 */
export function addKorbItem(items: KorbItem[], name: string): KorbItem[] {
  const clean = cleanName(name)
  if (!clean) return normalizeKorbItems(items)
  const list = normalizeKorbItems(items)
  const key = keyOf(clean)
  const existing = list.find((item) => keyOf(item.name) === key)
  if (existing) {
    return list.map((item) =>
      item.id === existing.id
        ? { ...item, done: false, qty: Math.min(99, item.qty + 1) }
        : item,
    )
  }
  return [
    {
      id: newId(),
      name: clean,
      qty: 1,
      done: false,
      createdAt: Date.now(),
    },
    ...list,
  ].slice(0, KORB_MAX_ITEMS)
}

export function toggleKorbItem(items: KorbItem[], id: string): KorbItem[] {
  return normalizeKorbItems(items).map((item) =>
    item.id === id ? { ...item, done: !item.done } : item,
  )
}

export function changeKorbQty(
  items: KorbItem[],
  id: string,
  delta: number,
): KorbItem[] {
  return normalizeKorbItems(items).map((item) =>
    item.id === id
      ? { ...item, qty: Math.min(99, Math.max(1, item.qty + delta)) }
      : item,
  )
}

export function removeKorbItem(items: KorbItem[], id: string): KorbItem[] {
  return normalizeKorbItems(items).filter((item) => item.id !== id)
}

export function clearDoneKorbItems(items: KorbItem[]): KorbItem[] {
  return normalizeKorbItems(items).filter((item) => !item.done)
}
