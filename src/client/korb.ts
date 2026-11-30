/**
 * Korb shopping list inside Jarvis.
 *
 * The full Korb Android app keeps its data in Room. The combined APK exposes a
 * read model through `MurekkepNative.korbSnapshot`; the browser stores that
 * snapshot in the Jarvis account preferences so the desktop sees the same
 * list, pantry, Pfand and cash data. The standalone web list remains the
 * fallback when no native bridge is present.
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
  /** Last mutation time; used to resolve cross-device edits deterministically. */
  updatedAt: number
  /** Denormalized fields from the native Korb snapshot. */
  unit?: string
  store?: string
  category?: string
  price?: number
  pfand?: number
}

export type KorbPantryItem = {
  id: string
  name: string
  qty: number
  min: number
  unit: string
  expiry: number | null
  store: string
  category: string
  price: number
}

export type KorbPfandItem = {
  id: string
  label: string
  unitAmount: number
  qty: number
  createdAt: number
  returned: boolean
  total: number
}

export type KorbMoneyEntry = {
  id: string
  account: 'CASH' | 'BANK'
  amount: number
  note: string
  createdAt: number
}

export type KorbHistoryItem = {
  id: string
  date: number
  total: number
  pfand: number
  store: string
}

export type KorbPantryDraft = {
  name: string
  qty: number
  min: number
  unit: string
  expiry: number | null
}

export type KorbPfandDraft = {
  label: string
  unitAmount: number
  qty: number
}

export type KorbMoneyDraft = {
  account: 'CASH' | 'BANK'
  amount: number
  note: string
}

export type KorbSnapshot = {
  updatedAt: number
  items: KorbItem[]
  pantry: KorbPantryItem[]
  pfand: KorbPfandItem[]
  money: KorbMoneyEntry[]
  history: KorbHistoryItem[]
  stores: { id: string; name: string; color: string }[]
  categories: { id: string; name: string; color: string }[]
}

/** Deleted item ids, mapped to the deletion time. Tombstones stop resurrection. */
export type KorbTombstones = Record<string, number>

export const KORB_MAX_TOMBSTONES = 500

/** A native write requested by the three-way merge. */
export type KorbMergeAction =
  | { kind: 'qty'; id: string; qty: number }
  | { kind: 'done'; id: string; done: boolean }
  | { kind: 'remove'; id: string }
  | { kind: 'add'; item: KorbItem }

export type KorbMergeResult = {
  items: KorbItem[]
  actions: KorbMergeAction[]
  deleted: KorbTombstones
}

/**
 * The subset of the Android bridge that edits Korb. Keeping it structural
 * lets the worker and tests import this module without the DOM-only
 * `native.ts` globals.
 */
export type KorbWriteBridge = {
  addKorbPantryItem?: (
    name: string,
    qty: number,
    min: number,
    expiry: number,
    unit: string,
  ) => string
  setKorbPantryQty?: (id: string, qty: number) => string
  deleteKorbPantryItem?: (id: string) => string
  addKorbPantryToList?: (id: string) => string
  addKorbPfandEntry?: (label: string, unitAmount: number, qty: number) => string
  setKorbPfandQty?: (id: string, qty: number) => string
  deleteKorbPfandEntry?: (id: string) => string
  cashInKorbPfand?: (id: string) => string
  cashInAllKorbPfand?: () => string
  clearReturnedKorbPfand?: () => string
  addKorbMoneyEntry?: (account: string, amount: number, note: string) => string
  deleteKorbMoneyEntry?: (id: string) => string
  /** Opens the native receipt OCR flow; the native screen saves to Room. */
  openKorbReceipt?: () => void
  /** Opens the native barcode scanner; confirming adds the product to the list. */
  openKorbBarcode?: () => void
}

/** Writes the editable Korb sections through the Android bridge. */
export type KorbNativeActions = {
  addPantry: (draft: KorbPantryDraft) => boolean
  setPantryQty: (id: string, qty: number) => void
  deletePantry: (id: string) => void
  pantryToList: (id: string) => void
  addPfand: (draft: KorbPfandDraft) => boolean
  setPfandQty: (id: string, qty: number) => void
  deletePfand: (id: string) => void
  cashInPfand: (id: string) => void
  cashInAllPfand: () => void
  clearReturnedPfand: () => void
  addMoney: (draft: KorbMoneyDraft) => boolean
  deleteMoney: (id: string) => void
  scanReceipt?: () => void
  scanBarcode?: () => void
}

/**
 * Builds the native write actions only when the combined APK exposes the
 * pantry bridge. A plain browser or an older APK gets `undefined`, leaving
 * Kiler, Pfand and Cebim read-only instead of offering buttons that fail.
 *
 * Every successful write calls [refresh] so the visible panel immediately
 * reflects what Room stored; a failed bridge reply leaves the form filled.
 */
export function createKorbActions(
  bridge: KorbWriteBridge | undefined,
  refresh: () => void,
): KorbNativeActions | undefined {
  if (!bridge || typeof bridge.addKorbPantryItem !== 'function') return undefined
  const addPantryItem = bridge.addKorbPantryItem
  const openReceipt =
    typeof bridge.openKorbReceipt === 'function' ? bridge.openKorbReceipt : undefined
  const openBarcode =
    typeof bridge.openKorbBarcode === 'function' ? bridge.openKorbBarcode : undefined

  const ok = (result: string | undefined): boolean =>
    typeof result === 'string' && result.startsWith('ok')
  const done = (result: string | undefined): void => {
    if (ok(result)) refresh()
  }

  return {
    addPantry: (draft) => {
      const saved = ok(
        addPantryItem(
          draft.name,
          draft.qty,
          draft.min,
          draft.expiry ?? 0,
          draft.unit,
        ),
      )
      if (saved) refresh()
      return saved
    },
    setPantryQty: (id, qty) => done(bridge.setKorbPantryQty?.(id, qty)),
    deletePantry: (id) => done(bridge.deleteKorbPantryItem?.(id)),
    pantryToList: (id) => done(bridge.addKorbPantryToList?.(id)),
    addPfand: (draft) => {
      const saved = ok(
        bridge.addKorbPfandEntry?.(draft.label, draft.unitAmount, draft.qty),
      )
      if (saved) refresh()
      return saved
    },
    setPfandQty: (id, qty) => done(bridge.setKorbPfandQty?.(id, qty)),
    deletePfand: (id) => done(bridge.deleteKorbPfandEntry?.(id)),
    cashInPfand: (id) => done(bridge.cashInKorbPfand?.(id)),
    cashInAllPfand: () => done(bridge.cashInAllKorbPfand?.()),
    clearReturnedPfand: () => done(bridge.clearReturnedKorbPfand?.()),
    addMoney: (draft) => {
      const saved = ok(
        bridge.addKorbMoneyEntry?.(draft.account, draft.amount, draft.note),
      )
      if (saved) refresh()
      return saved
    },
    deleteMoney: (id) => done(bridge.deleteKorbMoneyEntry?.(id)),
    scanReceipt: openReceipt ? () => openReceipt() : undefined,
    scanBarcode: openBarcode ? () => openBarcode() : undefined,
  }
}

const cleanName = (value: unknown): string =>
  typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, KORB_MAX_NAME)
    : ''

const cleanText = (value: unknown, max = KORB_MAX_NAME): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''

const cleanQty = (value: unknown): number => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(99, Math.max(1, Math.round(parsed)))
}

const cleanTime = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : Date.now()

/** A positive stored timestamp, or a fallback such as `createdAt`. */
const cleanStamp = (value: unknown, fallback: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : cleanTime(fallback)

const cleanMoney = (value: unknown): number | undefined => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : undefined
}

const cleanSigned = (value: unknown): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const cleanId = (value: unknown): string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value)
    ? value
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : ''

let fallbackId = 0

const newId = (): string => {
  const cryptoApi = globalThis as unknown as {
    crypto?: { randomUUID?: () => string }
  }
  const uuid = cryptoApi.crypto?.randomUUID?.()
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
    const id = cleanId(row.id) || newId()
    if (seen.has(id)) continue
    seen.add(id)
    const createdAt = cleanTime(row.createdAt ?? row.addedAt)
    items.push({
      id,
      name,
      qty: cleanQty(row.qty),
      done: row.done === true,
      createdAt,
      updatedAt: cleanStamp(row.updatedAt, createdAt),
      unit: typeof row.unit === 'string' ? row.unit.slice(0, 24) : undefined,
      store: cleanName(row.store) || undefined,
      category: cleanName(row.category) || undefined,
      price: cleanMoney(row.price),
      pfand: cleanMoney(row.pfand),
    })
    if (items.length >= KORB_MAX_ITEMS) break
  }
  return items
}

/**
 * Normalizes the native Korb read model. Unknown/malformed rows are dropped so
 * an older cached snapshot or a partial native reply cannot break the screen.
 */
export function normalizeKorbSnapshot(value: unknown): KorbSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>

  const pantry: KorbPantryItem[] = []
  if (Array.isArray(row.pantry)) {
    for (const [index, raw] of row.pantry.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Record<string, unknown>
      const name = cleanText(item.name)
      if (!name) continue
      const qty = Number(item.qty)
      const min = Number(item.min)
      const expiry = Number(item.expiry)
      pantry.push({
        id: cleanId(item.id) || `pantry-${index}`,
        name,
        qty: Number.isFinite(qty) ? Math.max(0, qty) : 0,
        min: Number.isFinite(min) ? Math.max(0, min) : 0,
        unit: cleanText(item.unit, 24) || 'Adet',
        expiry:
          typeof item.expiry === 'number' && Number.isFinite(expiry) && expiry > 0
            ? expiry
            : null,
        store: cleanText(item.store),
        category: cleanText(item.category),
        price: cleanMoney(item.price) ?? 0,
      })
    }
  }

  const pfand: KorbPfandItem[] = []
  if (Array.isArray(row.pfand)) {
    for (const [index, raw] of row.pfand.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Record<string, unknown>
      const label = cleanText(item.label) || 'Pfand'
      const qty = Number(item.qty)
      const unitAmount = Number(item.unitAmount)
      const total = Number(item.total)
      pfand.push({
        id: cleanId(item.id) || `pfand-${index}`,
        label,
        unitAmount: Number.isFinite(unitAmount) ? Math.max(0, unitAmount) : 0,
        qty: Number.isFinite(qty) ? Math.max(0, Math.round(qty)) : 0,
        createdAt: cleanTime(item.createdAt),
        returned: item.returned === true,
        total: Number.isFinite(total)
          ? Math.max(0, total)
          : Number.isFinite(unitAmount) && Number.isFinite(qty)
            ? Math.max(0, unitAmount * qty)
            : 0,
      })
    }
  }

  const money: KorbMoneyEntry[] = []
  if (Array.isArray(row.money)) {
    for (const [index, raw] of row.money.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Record<string, unknown>
      money.push({
        id: cleanId(item.id) || `money-${index}`,
        account: item.account === 'BANK' ? 'BANK' : 'CASH',
        amount: cleanSigned(item.amount),
        note: cleanText(item.note, 200),
        createdAt: cleanTime(item.createdAt),
      })
    }
  }

  const history: KorbHistoryItem[] = []
  if (Array.isArray(row.history)) {
    for (const [index, raw] of row.history.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Record<string, unknown>
      history.push({
        id: cleanId(item.id) || `history-${index}`,
        date: cleanTime(item.date),
        total: cleanMoney(item.total) ?? 0,
        pfand: cleanMoney(item.pfand) ?? 0,
        store: cleanText(item.store),
      })
    }
  }

  const named = (
    value: unknown,
    prefix: string,
  ): { id: string; name: string; color: string }[] => {
    if (!Array.isArray(value)) return []
    return value.flatMap((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
      const item = raw as Record<string, unknown>
      const name = cleanText(item.name)
      if (!name) return []
      return [
        {
          id: cleanId(item.id) || `${prefix}-${index}`,
          name,
          color: cleanText(item.color, 24) || '#8fb4ff',
        },
      ]
    })
  }

  return {
    updatedAt: cleanTime(row.updatedAt),
    items: normalizeKorbItems(row.items),
    pantry,
    pfand,
    money,
    history,
    stores: named(row.stores, 'store'),
    categories: named(row.categories, 'category'),
  }
}

/** Keeps only well-formed deletion tombstones, newest first. */
export function normalizeKorbTombstones(value: unknown): KorbTombstones {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const rows = Object.entries(value as Record<string, unknown>)
    .filter(
      ([id, deletedAt]) =>
        /^[A-Za-z0-9_-]{1,80}$/.test(id) &&
        typeof deletedAt === 'number' &&
        Number.isFinite(deletedAt) &&
        deletedAt > 0,
    )
    .sort((left, right) => (right[1] as number) - (left[1] as number))
    .slice(0, KORB_MAX_TOMBSTONES)
  return Object.fromEntries(rows) as KorbTombstones
}

/**
 * Three-way merge for the shared Korb list.
 *
 * - base: this device's last observed account list (null on a new device)
 * - local: the list on this device (native Room on the phone, prefs on desktop)
 * - remote: the list in the account prefs (what the other device wrote)
 *
 * A deletion is terminal and wins over an edit. For a conflicting quantity or
 * done edit, the newer `updatedAt` wins; otherwise a field the other side did
 * not touch is preserved. Remote-only rows are added unless their id carries a
 * deletion tombstone. The base snapshot is what lets a missing local row be
 * recognised as a deletion; without it, a tombstone is the only deletion proof.
 */
export function mergeKorbLists({
  base,
  local,
  remote,
  deleted,
}: {
  base: KorbItem[] | null
  local: KorbItem[]
  remote: KorbItem[]
  deleted?: KorbTombstones
}): KorbMergeResult {
  const baseItems = base === null ? null : normalizeKorbItems(base)
  const localItems = normalizeKorbItems(local)
  const remoteItems = normalizeKorbItems(remote)
  const tombstones = normalizeKorbTombstones(deleted)
  const now = Date.now()
  const baseById = new Map(baseItems?.map((item) => [item.id, item]))
  const localById = new Map(localItems.map((item) => [item.id, item]))
  const remoteById = new Map(remoteItems.map((item) => [item.id, item]))
  const items: KorbItem[] = []
  const actions: KorbMergeAction[] = []

  const markDeleted = (id: string, createdAt = 0) => {
    // Include the item's creation time so a phone clock that is ahead cannot
    // make a stale row look newer than the deletion.
    tombstones[id] = Math.max(tombstones[id] ?? 0, now, createdAt)
  }

  const ids = [
    ...localItems.map((item) => item.id),
    ...remoteItems.map((item) => item.id).filter((id) => !localById.has(id)),
    ...(baseItems ?? [])
      .map((item) => item.id)
      .filter((id) => !localById.has(id) && !remoteById.has(id)),
  ]

  for (const id of ids) {
    const localItem = localById.get(id)
    const remoteItem = remoteById.get(id)
    const baseItem = baseById.get(id)
    const deletedAt = tombstones[id]

    if (deletedAt) {
      const newestCreatedAt = Math.max(
        localItem?.createdAt ?? 0,
        remoteItem?.createdAt ?? 0,
      )
      // SQLite can reuse an id after a database reset; a genuinely newer row
      // is not the item the tombstone was written for.
      if (newestCreatedAt > deletedAt) delete tombstones[id]
      else {
        if (localItem) actions.push({ kind: 'remove', id })
        continue
      }
    }

    if (localItem && !remoteItem) {
      if (baseItem) {
        markDeleted(id, localItem.createdAt)
        actions.push({ kind: 'remove', id })
        continue
      }
      items.push(localItem)
      continue
    }

    if (!localItem && remoteItem) {
      if (baseItem) {
        // The phone deleted this row; never let the stale account copy win.
        markDeleted(id, remoteItem.createdAt)
        continue
      }
      items.push(remoteItem)
      actions.push({ kind: 'add', item: remoteItem })
      continue
    }

    if (!localItem && !remoteItem) {
      if (baseItem) markDeleted(id, baseItem.createdAt)
      continue
    }
    if (!localItem || !remoteItem) continue

    let qty = localItem.qty
    let done = localItem.done
    if (baseItem) {
      if (
        remoteItem.qty !== baseItem.qty &&
        (localItem.qty === baseItem.qty || remoteItem.updatedAt > localItem.updatedAt)
      ) {
        qty = remoteItem.qty
      }
      if (
        remoteItem.done !== baseItem.done &&
        (localItem.done === baseItem.done || remoteItem.updatedAt > localItem.updatedAt)
      ) {
        done = remoteItem.done
      }
    }

    items.push({
      ...localItem,
      qty,
      done,
      updatedAt: Math.max(localItem.updatedAt, remoteItem.updatedAt),
    })
    if (qty !== localItem.qty) actions.push({ kind: 'qty', id, qty })
    if (done !== localItem.done) actions.push({ kind: 'done', id, done })
  }

  return {
    items: items.slice(0, KORB_MAX_ITEMS),
    actions,
    deleted: normalizeKorbTombstones(tombstones),
  }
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
        ? {
            ...item,
            done: false,
            qty: Math.min(99, item.qty + 1),
            updatedAt: Date.now(),
          }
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
      updatedAt: Date.now(),
    },
    ...list,
  ].slice(0, KORB_MAX_ITEMS)
}

export function toggleKorbItem(items: KorbItem[], id: string): KorbItem[] {
  return normalizeKorbItems(items).map((item) =>
    item.id === id ? { ...item, done: !item.done, updatedAt: Date.now() } : item,
  )
}

export function changeKorbQty(
  items: KorbItem[],
  id: string,
  delta: number,
): KorbItem[] {
  return normalizeKorbItems(items).map((item) =>
    item.id === id
      ? {
          ...item,
          qty: Math.min(99, Math.max(1, item.qty + delta)),
          updatedAt: Date.now(),
        }
      : item,
  )
}

export function removeKorbItem(items: KorbItem[], id: string): KorbItem[] {
  return normalizeKorbItems(items).filter((item) => item.id !== id)
}

export function clearDoneKorbItems(items: KorbItem[]): KorbItem[] {
  return normalizeKorbItems(items).filter((item) => !item.done)
}
