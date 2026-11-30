import type { BlockChange, SavedBlock } from '../shared/types'
import { captureParts } from './captureText'

export type { SavedBlock } from '../shared/types'

export const MAX_BLOCKS = 30
export const MAX_BLOCK_TEXT = 20_000
const MAX_BLOCK_NAME = 60

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

const keyFor = (userId: string) => `murekkep.blocks.v1.${userId}`
const pendingKeyFor = (userId: string) => `murekkep.blocks.pending.v1.${userId}`
const migratedKeyFor = (userId: string) => `murekkep.blocks.synced.v1.${userId}`

/** Falls back to window.localStorage in the app; tests pass their own store. */
function storeOf(storage?: StorageLike): StorageLike | null {
  if (storage) return storage
  const scope = globalThis as typeof globalThis & {
    window?: { localStorage?: StorageLike }
  }
  try {
    return scope.window?.localStorage ?? null
  } catch {
    return null
  }
}

function storedBlock(value: unknown): SavedBlock | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<SavedBlock>
  if (
    typeof raw.id !== 'string' ||
    typeof raw.name !== 'string' ||
    typeof raw.text !== 'string' ||
    typeof raw.createdAt !== 'number' ||
    !Number.isFinite(raw.createdAt)
  )
    return null
  const createdAt = Math.max(0, Math.floor(raw.createdAt))
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? Math.max(0, Math.floor(raw.updatedAt))
      : createdAt
  return {
    id: raw.id,
    name: raw.name.slice(0, MAX_BLOCK_NAME),
    text: raw.text.slice(0, MAX_BLOCK_TEXT),
    createdAt,
    updatedAt,
  }
}

function blockChange(value: unknown): BlockChange | null {
  const block = storedBlock(value)
  if (!block) return null
  const deleted = (value as Partial<BlockChange>).deleted
  if (typeof deleted !== 'boolean') return null
  return { ...block, deleted }
}

export function readBlocks(
  userId: string,
  storage?: StorageLike,
): SavedBlock[] {
  const store = storeOf(storage)
  if (!store) return []
  try {
    const parsed = JSON.parse(store.getItem(keyFor(userId)) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(storedBlock)
      .filter((block): block is SavedBlock => block !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_BLOCKS)
  } catch {
    return []
  }
}

export function writeBlocks(
  userId: string,
  blocks: SavedBlock[],
  storage?: StorageLike,
) {
  const store = storeOf(storage)
  if (!store) return
  try {
    store.setItem(keyFor(userId), JSON.stringify(blocks.slice(0, MAX_BLOCKS)))
  } catch {
    // A full quota must not break writing; the in-memory list still updates.
  }
}

export function readPendingBlocks(
  userId: string,
  storage?: StorageLike,
): Record<string, BlockChange> {
  const store = storeOf(storage)
  if (!store) return {}
  try {
    const parsed = JSON.parse(
      store.getItem(pendingKeyFor(userId)) ?? '{}',
    ) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const pending: Record<string, BlockChange> = {}
    for (const [id, value] of Object.entries(parsed)) {
      const change = blockChange(value)
      if (change && change.id === id) pending[id] = change
    }
    return pending
  } catch {
    return {}
  }
}

export function writePendingBlocks(
  userId: string,
  pending: Record<string, BlockChange>,
  storage?: StorageLike,
) {
  const store = storeOf(storage)
  if (!store) return
  try {
    store.setItem(pendingKeyFor(userId), JSON.stringify(pending))
  } catch {
    // The block itself is still cached; the next online edit retries.
  }
}

export function readBlocksMigrated(userId: string, storage?: StorageLike): boolean {
  const store = storeOf(storage)
  if (!store) return false
  try {
    return store.getItem(migratedKeyFor(userId)) === '1'
  } catch {
    return false
  }
}

export function markBlocksMigrated(userId: string, storage?: StorageLike) {
  const store = storeOf(storage)
  if (!store) return
  try {
    store.setItem(migratedKeyFor(userId), '1')
  } catch {
    // Repeating the harmless first upload is fine without storage access.
  }
}

/** First meaningful line, with Markdown markers removed, becomes the name. */
export function blockName(text: string): string {
  const line =
    text
      .split('\n')
      .map((item) => item.trim())
      .find(Boolean) ?? ''
  const cleaned = line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/^[-*+]\s+(\[[ xX]\]\s*)?/, '')
    .replace(/[*_`~]/g, '')
    .trim()
  if (cleaned) return cleaned.slice(0, MAX_BLOCK_NAME)
  const date = new Date().toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
  })
  return `Blok · ${date}`
}

/**
 * Opening a block usually lifts its first line into the note title. A block
 * that starts with a list, task, quote, table or code fence must keep that
 * line in the body so its Markdown formatting survives reuse.
 */
export function blockNoteParts(text: string): { title: string; body: string } {
  const clean = text.replace(/\r\n?/g, '\n').trim()
  if (/^\s*(?:[-*+]\s|\d+[.)]\s|>|```|\|)/.test(clean))
    return { title: blockName(clean), body: clean }
  return captureParts(clean)
}

export function makeBlock(rawText: string, now = Date.now()): SavedBlock | null {
  const text = rawText.replace(/\r\n/g, '\n').trim().slice(0, MAX_BLOCK_TEXT)
  if (!text) return null
  const createdAt = Math.max(0, Math.floor(now))
  return {
    id: `block-${createdAt}-${Math.random().toString(36).slice(2, 8)}`,
    name: blockName(text),
    text,
    createdAt,
    updatedAt: createdAt,
  }
}

/**
 * Local blocks the server has never seen, followed by queued operations. A
 * block with a pending change is sent once, through the queue.
 */
export function firstUploadChanges(
  server: SavedBlock[],
  local: SavedBlock[],
  pending: Record<string, BlockChange>,
): BlockChange[] {
  const knownIds = new Set(server.map((block) => block.id))
  const knownTexts = new Set(server.map((block) => block.text))
  const queued = new Set(Object.keys(pending))
  const missing = local
    .filter(
      (block) =>
        !knownIds.has(block.id) &&
        !knownTexts.has(block.text) &&
        !queued.has(block.id),
    )
    .map((block): BlockChange => ({ ...block, deleted: false }))
  return [...missing, ...Object.values(pending)]
}

/** Server list plus still-pending local edits/deletions, newest first. */
export function mergeBlocks(
  server: SavedBlock[],
  pending: Record<string, BlockChange>,
): SavedBlock[] {
  const blocks = new Map(server.map((block) => [block.id, block]))
  for (const change of Object.values(pending)) {
    if (change.deleted) {
      blocks.delete(change.id)
      continue
    }
    const { deleted: _deleted, ...block } = change
    blocks.set(block.id, block)
  }
  return [...blocks.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_BLOCKS)
}
