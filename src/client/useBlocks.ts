import { useCallback, useEffect, useRef, useState } from 'react'
import type { BlockChange, BlockSyncResponse, SavedBlock } from '../shared/types'
import { ApiError, api, postJson } from './api'
import { subscribeToChanges } from './realtime'
import {
  MAX_BLOCKS,
  MAX_BLOCK_TEXT,
  blockName,
  firstUploadChanges,
  makeBlock,
  markBlocksMigrated,
  mergeBlocks,
  readBlocks,
  readBlocksMigrated,
  readPendingBlocks,
  writeBlocks,
  writePendingBlocks,
} from './blocks'

/** Realtime pushes edits; this interval only covers a missed socket. */
const SYNC_MS = 300_000

const lastSyncKeyFor = (userId: string) => `murekkep.blocks.lastSync.v1.${userId}`

function readLastSync(userId: string): number {
  try {
    const value = Number(window.localStorage.getItem(lastSyncKeyFor(userId)))
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

function writeLastSync(userId: string, at: number) {
  try {
    window.localStorage.setItem(lastSyncKeyFor(userId), String(at))
  } catch {
    // The status line falls back to "henüz eşitlenmedi" without storage.
  }
}

/**
 * Account-scoped block library. The device cache stays usable offline while
 * pending edits are uploaded before the server list replaces the cache.
 */
export function useBlocks(userId: string) {
  const [blocks, setBlocks] = useState<SavedBlock[]>(() => readBlocks(userId))
  const [syncError, setSyncError] = useState('')
  const [lastSyncAt, setLastSyncAt] = useState(() => readLastSync(userId))
  const [offline, setOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  )
  const blocksRef = useRef(blocks)
  const pending = useRef<Record<string, BlockChange>>(readPendingBlocks(userId))
  const migrated = useRef(readBlocksMigrated(userId))
  const busy = useRef(false)
  const again = useRef(false)
  const runSyncRef = useRef<() => Promise<void>>(async () => {})

  const commit = useCallback(
    (next: SavedBlock[]) => {
      blocksRef.current = next
      setBlocks(next)
      writeBlocks(userId, next)
    },
    [userId],
  )

  const runSync = useCallback(async () => {
    if (busy.current) {
      again.current = true
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      // Being offline is a normal state, not a sync failure to report.
      setOffline(true)
      return
    }
    busy.current = true
    try {
      const sent = new Map<string, string>()
      const rememberPending = () => {
        for (const change of Object.values(pending.current))
          sent.set(change.id, JSON.stringify(change))
      }

      let server: SavedBlock[]
      if (!migrated.current) {
        // First run on this device: the server may already have blocks from
        // another device, so upload only local entries it does not know.
        const remote = (await api<BlockSyncResponse>('/api/blocks')).blocks
        rememberPending()
        const changes = firstUploadChanges(
          remote,
          readBlocks(userId),
          pending.current,
        )
        if (changes.length) {
          server = (
            await postJson<BlockSyncResponse>('/api/blocks/sync', { changes })
          ).blocks
        } else {
          server = remote
        }
        migrated.current = true
        markBlocksMigrated(userId)
      } else {
        rememberPending()
        const changes = Object.values(pending.current)
        if (changes.length) {
          server = (
            await postJson<BlockSyncResponse>('/api/blocks/sync', { changes })
          ).blocks
        } else {
          server = (await api<BlockSyncResponse>('/api/blocks')).blocks
        }
      }

      // Only clear operations that were not replaced while the request ran.
      for (const [id, json] of sent) {
        const current = pending.current[id]
        if (current && JSON.stringify(current) === json) delete pending.current[id]
      }
      writePendingBlocks(userId, pending.current)
      commit(mergeBlocks(server, pending.current))
      const syncedAt = Date.now()
      setSyncError('')
      setOffline(false)
      setLastSyncAt(syncedAt)
      writeLastSync(userId, syncedAt)
    } catch (cause) {
      const unreachable =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        (cause instanceof ApiError && cause.status === 0)
      if (unreachable) {
        // Losing the connection is not an error the menu should shout about;
        // the queue stays on the device and the next online sync drains it.
        setOffline(true)
        setSyncError('')
      } else {
        setOffline(false)
        setSyncError(
          cause instanceof Error ? cause.message : 'Bloklar eşitlenemedi.',
        )
      }
    } finally {
      busy.current = false
      if (again.current) {
        again.current = false
        window.setTimeout(() => void runSyncRef.current(), 0)
      }
    }
  }, [commit, userId])

  useEffect(() => {
    runSyncRef.current = runSync
    void runSync()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void runSync()
    }, SYNC_MS)
    const pull = () => {
      if (document.visibilityState === 'visible') void runSync()
    }
    const online = () => {
      setOffline(false)
      void runSync()
    }
    const gone = () => setOffline(true)
    const unsubscribe = subscribeToChanges(userId, () => void runSync())
    window.addEventListener('focus', pull)
    window.addEventListener('online', online)
    window.addEventListener('offline', gone)
    document.addEventListener('visibilitychange', pull)
    return () => {
      window.clearInterval(interval)
      unsubscribe()
      window.removeEventListener('focus', pull)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', gone)
      document.removeEventListener('visibilitychange', pull)
    }
  }, [runSync])

  const saveBlock = useCallback(
    (rawText: string) => {
      const text = rawText.replace(/\r\n/g, '\n').trim().slice(0, MAX_BLOCK_TEXT)
      if (!text) return { block: null, duplicate: false }
      const now = Date.now()
      const current = blocksRef.current
      const existing = current.find((block) => block.text === text)
      const block: SavedBlock = existing
        ? { ...existing, name: blockName(text), updatedAt: now }
        : makeBlock(text, now)!
      const next = [
        block,
        ...current.filter((item) => item.id !== block.id),
      ].slice(0, MAX_BLOCKS)
      pending.current[block.id] = { ...block, deleted: false }
      writePendingBlocks(userId, pending.current)
      commit(next)
      void runSync()
      return { block, duplicate: Boolean(existing) }
    },
    [commit, runSync, userId],
  )

  const removeBlock = useCallback(
    (id: string) => {
      const block = blocksRef.current.find((item) => item.id === id)
      if (!block) return
      pending.current[id] = { ...block, deleted: true, updatedAt: Date.now() }
      writePendingBlocks(userId, pending.current)
      commit(blocksRef.current.filter((item) => item.id !== id))
      void runSync()
    },
    [commit, runSync, userId],
  )

  return {
    blocks,
    saveBlock,
    removeBlock,
    syncNow: runSync,
    syncError,
    lastSyncAt,
    offline,
  }
}
