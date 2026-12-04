import { useCallback, useEffect, useRef, useState } from 'react'
import type { Notebook, Note, SyncResponse } from '../shared/types'
import { api } from './api'
import { subscribeToChanges } from './realtime'

/** Realtime delivers edits; this interval is only a safety net. */
const POLL_MS = 300_000
/** A tab left open without activity slows down until the next interaction. */
const MAX_POLL_MS = 600_000
const SAVE_DELAY_MS = 650
const MAX_CHANGES = 8
const MAX_NOTEBOOKS = 24
const CHANNEL = 'murekkep-sync'

export type SyncStatus =
  | 'loading'
  | 'syncing'
  | 'saving'
  | 'synced'
  | 'offline'
  | 'error'

export type Filter =
  | 'all'
  | 'tasks'
  | 'pinned'
  | 'archive'
  | 'trash'
  | `tag:${string}`
  | `folder:${string}`

type Cache = {
  notes: Note[]
  pending: Note[]
  notebooks: Notebook[]
  pendingNotebooks: Notebook[]
  cursor: number
}

/** A note waiting in the send queue, as the sync panel lists it. */
export type PendingNote = { id: string; title: string; deleted: boolean }

/** The sync wire format can leave the drawing out of text-only saves. */
type SyncNote = Note & {
  inkChanged?: boolean
  forceVersion?: boolean
  purge?: boolean
}

function readPendingNotes(outbox: Map<string, string>): PendingNote[] {
  const list: PendingNote[] = []
  for (const json of outbox.values()) {
    try {
      const note = JSON.parse(json) as Note
      list.push({
        id: note.id,
        title: note.title.trim() || 'Başlıksız not',
        deleted: note.deleted,
      })
    } catch {
      // A corrupt queue entry is dropped by the next sync round anyway.
    }
  }
  return list.sort((a, b) => a.title.localeCompare(b.title, 'tr'))
}

export function clearNotesCache(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (
        key.startsWith('murekkep.cache.') ||
        key.startsWith('murekkep.blocks.') ||
        key.startsWith('murekkep.last.') ||
        key === 'murekkep.searches.v1'
      )
        window.localStorage.removeItem(key)
    }
  } catch {
    // Nothing to clean if storage is unavailable.
  }
}

export function emptyNote(folder = ''): Note {
  const now = Date.now()
  return {
    id: crypto.randomUUID(),
    title: '',
    body: '',
    tags: [],
    folder,
    color: 'none',
    ink: [],
    template: 'blank',
    pageColor: 'default',
    pinned: false,
    archived: false,
    deleted: false,
    createdAt: now,
    updatedAt: now,
    rev: 0,
  }
}

export function isBlankNote(note: Note): boolean {
  return !note.title.trim() && !note.body.trim() && note.ink.length === 0
}

/**
 * A note from an older build — or from a backup made on another install — can
 * be missing fields this build writes. Fill the gaps instead of dropping the
 * record, so an old .json still restores.
 */
function normalizeNote(value: unknown): Note | null {
  if (!value || typeof value !== 'object') return null
  const note = value as Partial<Note>
  if (
    typeof note.id !== 'string' ||
    typeof note.title !== 'string' ||
    typeof note.body !== 'string' ||
    typeof note.updatedAt !== 'number' ||
    !Number.isFinite(note.updatedAt)
  )
    return null
  const number = (input: unknown, fallback: number) =>
    typeof input === 'number' && Number.isFinite(input) ? input : fallback
  const str = (input: unknown, fallback: string) =>
    typeof input === 'string' ? input : fallback
  return {
    id: note.id,
    title: note.title,
    body: note.body,
    tags: Array.isArray(note.tags)
      ? note.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    folder: str(note.folder, ''),
    color: str(note.color, 'none') as Note['color'],
    ink: Array.isArray(note.ink) ? (note.ink as Note['ink']) : [],
    template: str(note.template, 'blank') as Note['template'],
    pageColor: str(note.pageColor, 'default') as Note['pageColor'],
    pinned: note.pinned === true,
    archived: note.archived === true,
    deleted: note.deleted === true,
    createdAt: number(note.createdAt, note.updatedAt),
    updatedAt: note.updatedAt,
    rev: number(note.rev, 0),
  }
}

function normalizeNotebook(value: unknown): Notebook | null {
  if (!value || typeof value !== 'object') return null
  const book = value as Partial<Notebook>
  if (
    typeof book.id !== 'string' ||
    typeof book.name !== 'string' ||
    typeof book.updatedAt !== 'number' ||
    !Number.isFinite(book.updatedAt)
  )
    return null
  return {
    id: book.id,
    name: book.name,
    deleted: book.deleted === true,
    createdAt:
      typeof book.createdAt === 'number' && Number.isFinite(book.createdAt)
        ? book.createdAt
        : book.updatedAt,
    updatedAt: book.updatedAt,
  }
}

/** Notes cached by an older build lack the newer page fields. */
const withPageDefaults = (note: Note): Note => {
  const partial = note as Partial<Note>
  return {
    ...note,
    template: partial.template ?? 'blank',
    pageColor: partial.pageColor ?? 'default',
    rev:
      typeof partial.rev === 'number' && Number.isFinite(partial.rev)
        ? partial.rev
        : 0,
  }
}

function readCache(key: string): Cache {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw)
      return { notes: [], pending: [], notebooks: [], pendingNotebooks: [], cursor: 0 }
    const parsed = JSON.parse(raw) as Partial<Cache>
    return {
      notes: Array.isArray(parsed.notes)
        ? parsed.notes
            .map(normalizeNote)
            .filter((note): note is Note => note !== null)
        : [],
      pending: Array.isArray(parsed.pending)
        ? parsed.pending
            .map(normalizeNote)
            .filter((note): note is Note => note !== null)
        : [],
      notebooks: Array.isArray(parsed.notebooks)
        ? parsed.notebooks
            .map(normalizeNotebook)
            .filter((book): book is Notebook => book !== null)
        : [],
      pendingNotebooks: Array.isArray(parsed.pendingNotebooks)
        ? parsed.pendingNotebooks
            .map(normalizeNotebook)
            .filter((book): book is Notebook => book !== null)
        : [],
      cursor:
        typeof parsed.cursor === 'number' && Number.isFinite(parsed.cursor)
          ? parsed.cursor
          : 0,
    }
  } catch {
    return { notes: [], pending: [], notebooks: [], pendingNotebooks: [], cursor: 0 }
  }
}

export function useNotes(userId: string) {
  const cacheKey = `murekkep.cache.v3.${userId}`
  const boot = useRef<{
    notes: Record<string, Note>
    pending: [string, string][]
    notebooks: Record<string, Notebook>
    pendingNotebooks: [string, string][]
    cursor: number
  } | null>(null)
  if (!boot.current) {
    const cache = readCache(cacheKey)
    const notes: Record<string, Note> = {}
    for (const note of cache.notes) notes[note.id] = note
    const pending: [string, string][] = []
    for (const note of cache.pending) {
      notes[note.id] = note
      pending.push([note.id, JSON.stringify(note)])
    }
    const books: Record<string, Notebook> = {}
    for (const book of cache.notebooks) books[book.id] = book
    const pendingBooks: [string, string][] = []
    for (const book of cache.pendingNotebooks) {
      books[book.id] = book
      pendingBooks.push([book.id, JSON.stringify(book)])
    }
    boot.current = {
      notes,
      pending,
      notebooks: books,
      pendingNotebooks: pendingBooks,
      cursor: cache.cursor,
    }
  }
  const initial = boot.current!

  const local = useRef<Record<string, Note>>(initial.notes)
  const outbox = useRef(new Map<string, string>(initial.pending))
  const localBooks = useRef<Record<string, Notebook>>(initial.notebooks)
  const bookOutbox = useRef(new Map<string, string>(initial.pendingNotebooks))
  const cursor = useRef(initial.cursor)
  const timer = useRef<number | null>(null)
  const persistTimer = useRef<number | null>(null)
  const busy = useRef(false)
  const again = useRef(false)
  const enabled = useRef(false)
  const channel = useRef<BroadcastChannel | null>(null)

  const [notes, setNotes] = useState<Record<string, Note>>(local.current)
  const [bookRecords, setBookRecords] = useState<Record<string, Notebook>>(
    localBooks.current,
  )
  const [status, setStatus] = useState<SyncStatus>('loading')
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  const [pending, setPending] = useState(
    outbox.current.size + bookOutbox.current.size,
  )
  const [pendingNotes, setPendingNotes] = useState<PendingNote[]>(() =>
    readPendingNotes(outbox.current),
  )
  const [error, setError] = useState('')
  const [conflictNotice, setConflictNotice] = useState('')

  /** Keeps the counter and the panel's list in step with the queue. */
  const publishPending = useCallback(() => {
    setPending(outbox.current.size + bookOutbox.current.size)
    setPendingNotes(readPendingNotes(outbox.current))
  }, [])

  const commit = useCallback(() => setNotes({ ...local.current }), [])
  const commitBooks = useCallback(
    () => setBookRecords({ ...localBooks.current }),
    [],
  )

  const persistNow = useCallback(() => {
    try {
      window.localStorage.setItem(
        cacheKey,
        JSON.stringify({
          notes: Object.values(local.current),
          pending: [...outbox.current.values()].map(
            (json) => JSON.parse(json) as Note,
          ),
          notebooks: Object.values(localBooks.current),
          pendingNotebooks: [...bookOutbox.current.values()].map(
            (json) => JSON.parse(json) as Notebook,
          ),
          cursor: cursor.current,
        }),
      )
    } catch {
      // A full quota must never break the editor.
    }
  }, [cacheKey])

  /** Keystrokes should not rewrite the whole cache every time. */
  const persistSoon = useCallback(() => {
    if (persistTimer.current !== null) return
    persistTimer.current = window.setTimeout(() => {
      persistTimer.current = null
      persistNow()
    }, 500)
  }, [persistNow])

  const runSync = useCallback(async () => {
    const pendingCount = outbox.current.size + bookOutbox.current.size
    if (!enabled.current)
      return { ok: false, pending: pendingCount, error: 'Hesap henüz hazır değil.' }
    // Offline writing is the point of the local cache: skip the request
    // entirely instead of failing one every few seconds.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus('offline')
      setError('Çevrimdışısın. Yazdıkların cihazda duruyor.')
      return { ok: false, pending: pendingCount, error: 'Çevrimdışısın.' }
    }
    if (busy.current) {
      again.current = true
      return { ok: false, pending: pendingCount, error: 'Eşitleme sürüyor.' }
    }
    busy.current = true
    if (outbox.current.size || bookOutbox.current.size) setStatus('saving')
    const notices: string[] = []
    try {
      for (let round = 0; round < 12; round += 1) {
        const sent = new Map<string, string>()
        const changes: Note[] = []
        for (const [id, json] of outbox.current) {
          if (changes.length >= MAX_CHANGES) break
          const note = JSON.parse(json) as SyncNote
          // Blank drafts are not worth a request; keep them local until typed.
          if (!note.deleted && isBlankNote(note)) {
            outbox.current.delete(id)
            continue
          }
          // Text-only saves leave the drawing out of the request entirely.
          if (note.inkChanged === false) note.ink = []
          sent.set(id, json)
          changes.push(note)
        }

        const sentBooks = new Map<string, string>()
        const notebookChanges: Notebook[] = []
        for (const [id, json] of bookOutbox.current) {
          if (notebookChanges.length >= MAX_NOTEBOOKS) break
          sentBooks.set(id, json)
          notebookChanges.push(JSON.parse(json) as Notebook)
        }

        const data = await api<SyncResponse>('/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            since: cursor.current,
            protocol: 2,
            changes,
            notebooks: notebookChanges,
          }),
        })

        for (const note of data.applied) {
          const payload = sent.get(note.id)
          if (payload === undefined) continue
          if (outbox.current.get(note.id) !== payload) continue
          outbox.current.delete(note.id)
          if (!local.current[note.id]) {
            // A purge is refused when another device restored the note; put
            // the live row back instead of waiting for the next pull.
            const sentNote = JSON.parse(payload) as SyncNote
            if (sentNote.deleted && !note.deleted) local.current[note.id] = note
            // Otherwise the note was purged here while the request was in
            // flight.
            continue
          }
          local.current[note.id] = note
        }
        for (const conflict of data.conflicts ?? []) {
          notices.push(conflict.copy.title)
          local.current[conflict.copy.id] = conflict.copy
          const payload = sent.get(conflict.noteId)
          if (
            payload !== undefined &&
            outbox.current.get(conflict.noteId) === payload
          ) {
            // Nothing newer was typed here, so the server version wins and the
            // rejected text lives on in the conflict copy.
            outbox.current.delete(conflict.noteId)
            local.current[conflict.noteId] = conflict.kept
          }
        }

        for (const note of data.notes) {
          if (outbox.current.has(note.id))
            continue // local edits win until they have been pushed
          const current = local.current[note.id]
          if (current && current.updatedAt > note.updatedAt) continue
          if (!current && note.deleted) continue
          local.current[note.id] = note
        }

        for (const book of data.appliedNotebooks ?? []) {
          const payload = sentBooks.get(book.id)
          if (payload === undefined) continue
          if (bookOutbox.current.get(book.id) !== payload) continue
          bookOutbox.current.delete(book.id)
          if (!localBooks.current[book.id]) continue
          localBooks.current[book.id] = book
        }
        for (const book of data.notebooks ?? []) {
          if (bookOutbox.current.has(book.id)) continue
          const current = localBooks.current[book.id]
          if (current && current.updatedAt > book.updatedAt) continue
          if (!current && book.deleted) continue
          localBooks.current[book.id] = book
        }

        cursor.current = data.cursor
        publishPending()
        commit()
        commitBooks()
        persistNow()
        if (data.applied.length) channel.current?.postMessage('push')
        if (
          !data.hasMore &&
          outbox.current.size === 0 &&
          bookOutbox.current.size === 0
        )
          break
      }
      setStatus('synced')
      setSyncedAt(Date.now())
      setError('')
      if (notices.length)
        setConflictNotice(
          notices.length === 1
            ? `Çakışma: “${notices[0]}” ayrı bir not olarak kaydedildi`
            : `Çakışma: ${notices.length} not ayrı kopya olarak kaydedildi`,
        )
      // A large restore holds more than one round's worth of notes; keep
      // pushing instead of waiting for the next poll.
      if (outbox.current.size || bookOutbox.current.size) again.current = true
      return {
        ok: true,
        pending: outbox.current.size + bookOutbox.current.size,
        error: '',
      }
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : 'Senkronizasyon başarısız oldu.'
      // A server-side failure (revision guard, RLS, schema) is not the same as
      // being offline; saying "çevrimdışısın" sends the user to their Wi-Fi.
      const online =
        typeof navigator === 'undefined' || navigator.onLine !== false
      setStatus(online ? 'error' : 'offline')
      setError(message)
      return { ok: false, pending: pendingCount, error: message }
    } finally {
      busy.current = false
      if (again.current) {
        again.current = false
        window.setTimeout(() => void runSync(), 0)
      }
    }
  }, [commit, commitBooks, persistNow])

  const scheduleSave = useCallback(() => {
    setStatus('saving')
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void runSync()
    }, SAVE_DELAY_MS)
  }, [runSync])

  const queue = useCallback((note: SyncNote) => {
    // A drawing change queued in this round must survive a later text-only
    // patch before the request is sent; never downgrade it to “unchanged”.
    let inkChanged = note.inkChanged !== false
    let forceVersion = note.forceVersion === true
    let purge = note.purge === true
    const previous = outbox.current.get(note.id)
    if (previous) {
      try {
        const queued = JSON.parse(previous) as SyncNote
        if (queued.inkChanged !== false) inkChanged = true
        if (queued.forceVersion) forceVersion = true
        if (queued.purge) purge = true
      } catch {
        inkChanged = true
      }
    }
    outbox.current.set(
      note.id,
      JSON.stringify({ ...note, inkChanged, forceVersion, purge }),
    )
    setPending(outbox.current.size + bookOutbox.current.size)
    setPendingNotes(readPendingNotes(outbox.current))
  }, [])

  const queueBook = useCallback((book: Notebook) => {
    bookOutbox.current.set(book.id, JSON.stringify(book))
    setPending(outbox.current.size + bookOutbox.current.size)
    scheduleSave()
  }, [scheduleSave])

  const createNote = useCallback(
    (draft?: Partial<Note>) => {
      const note: Note = { ...emptyNote(), ...draft }
      local.current[note.id] = note
      queue(note)
      commit()
      persistSoon()
      scheduleSave()
      return note
    },
    [commit, persistSoon, queue, scheduleSave],
  )

  const updateNote = useCallback(
    (id: string, patch: Partial<Note>, options?: { forceVersion?: boolean }) => {
      const current = local.current[id]
      if (!current) return
      const note: Note = {
        ...current,
        ...patch,
        updatedAt: Date.now(),
        rev: current.rev + 1,
      }
      local.current[id] = note
      queue({
        ...note,
        inkChanged: patch.ink !== undefined,
        forceVersion: options?.forceVersion === true,
      })
      commit()
      persistSoon()
      scheduleSave()
    },
    [commit, persistSoon, queue, scheduleSave],
  )

  /** Removes a trashed note for good; the tombstone still syncs everywhere. */
  const purgeNote = useCallback(
    (id: string) => {
      const note = local.current[id]
      if (!note) return
      queue({
        ...note,
        deleted: true,
        purge: true,
        updatedAt: Date.now(),
        rev: note.rev + 1,
      })
      delete local.current[id]
      commit()
      persistSoon()
      scheduleSave()
    },
    [commit, persistSoon, queue, scheduleSave],
  )

  /**
   * A search hit can point at a note outside the device's 200-note window.
   * Pull that one note from the server and keep it locally.
   */
  const loadNote = useCallback(
    async (id: string): Promise<Note | null> => {
      const cached = local.current[id]
      if (cached && !cached.deleted) return cached
      try {
        const data = await api<{ note: Note }>(
          `/api/notes/${encodeURIComponent(id)}`,
        )
        if (data.note.deleted) return null
        const note = withPageDefaults(data.note)
        local.current[note.id] = note
        commit()
        persistSoon()
        return note
      } catch {
        return null
      }
    },
    [commit, persistSoon],
  )

  /** Empty notebooks live on their own so they show up on every device. */
  const createNotebook = useCallback(
    (rawName: string): Notebook | null => {
      const name = rawName.trim().replace(/\s+/g, ' ').slice(0, 60)
      if (!name) return null
      const duplicate = Object.values(localBooks.current).find(
        (book) =>
          !book.deleted &&
          book.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'),
      )
      if (duplicate) return duplicate
      const now = Date.now()
      const book: Notebook = {
        id: crypto.randomUUID(),
        name,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      }
      localBooks.current[book.id] = book
      queueBook(book)
      commitBooks()
      persistNow()
      return book
    },
    [commitBooks, persistNow, queueBook],
  )

  const renameNotebook = useCallback(
    (fromName: string, rawName: string): boolean => {
      const from = fromName.trim()
      const to = rawName.trim().replace(/\s+/g, ' ').slice(0, 60)
      if (!to) return false
      if (to === from) return true
      const lowered = to.toLocaleLowerCase('tr')
      const clash = Object.values(localBooks.current).some(
        (book) => !book.deleted && book.name.toLocaleLowerCase('tr') === lowered,
      )
      const folderClash = Object.values(local.current).some(
        (note) => !note.deleted && note.folder === to,
      )
      if (clash || folderClash) return false
      for (const book of Object.values(localBooks.current)) {
        if (book.deleted || book.name !== from) continue
        const next = { ...book, name: to, updatedAt: Date.now() }
        localBooks.current[book.id] = next
        queueBook(next)
      }
      for (const note of Object.values(local.current)) {
        if (note.deleted || note.folder !== from) continue
        updateNote(note.id, { folder: to })
      }
      commitBooks()
      persistNow()
      return true
    },
    [commitBooks, persistNow, queueBook, updateNote],
  )

  /** Restores a JSON backup: newer records win, nothing is deleted. */
  const importData = useCallback(
    (incomingNotes: unknown[], incomingBooks: unknown[]) => {
      let added = 0
      let invalid = 0
      let current = 0
      let trashed = 0
      let archived = 0
      for (const raw of incomingNotes) {
        const parsed = normalizeNote(raw)
        if (!parsed || !/^[A-Za-z0-9_-]{8,64}$/.test(parsed.id)) {
          invalid += 1
          continue
        }
        const existing = local.current[parsed.id]
        if (existing && existing.updatedAt >= parsed.updatedAt) {
          current += 1
          continue
        }
        const note: Note = { ...parsed, rev: (existing?.rev ?? 0) + 1 }
        local.current[note.id] = note
        outbox.current.set(note.id, JSON.stringify(note))
        if (note.deleted) trashed += 1
        else if (note.archived) archived += 1
        added += 1
      }
      for (const raw of incomingBooks) {
        const book = normalizeNotebook(raw)
        if (!book || !/^[A-Za-z0-9_-]{8,64}$/.test(book.id)) {
          invalid += 1
          continue
        }
        const existing = localBooks.current[book.id]
        if (existing && existing.updatedAt >= book.updatedAt) {
          current += 1
          continue
        }
        localBooks.current[book.id] = book
        bookOutbox.current.set(book.id, JSON.stringify(book))
        added += 1
      }
      if (added) {
        publishPending()
        commit()
        commitBooks()
        persistNow()
        scheduleSave()
      }
      return { added, invalid, current, trashed, archived }
    },
    [commit, commitBooks, persistNow, scheduleSave],
  )

  /** Deleting a notebook keeps its notes; they simply leave the notebook. */
  const deleteNotebook = useCallback(
    (name: string) => {
      const target = name.trim()
      for (const book of Object.values(localBooks.current)) {
        if (book.deleted || book.name !== target) continue
        const next = { ...book, deleted: true, updatedAt: Date.now() }
        localBooks.current[book.id] = next
        queueBook(next)
      }
      for (const note of Object.values(local.current)) {
        if (note.deleted || note.folder !== target) continue
        updateNote(note.id, { folder: '' })
      }
      commitBooks()
      persistNow()
    },
    [commitBooks, persistNow, queueBook, updateNote],
  )

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const instance = new BroadcastChannel(CHANNEL)
    channel.current = instance
    instance.onmessage = () => void runSync()
    return () => {
      instance.close()
      channel.current = null
    }
  }, [runSync])

  // Another device's edit arrives as a push, so nothing has to poll for it.
  useEffect(
    () => (userId ? subscribeToChanges(userId, () => void runSync()) : undefined),
    [runSync, userId],
  )

  useEffect(() => {
    const restored = () => void runSync()
    window.addEventListener('murekkep:restored', restored)
    return () => window.removeEventListener('murekkep:restored', restored)
  }, [runSync])

  const enabledNow = Boolean(userId)
  useEffect(() => {
    enabled.current = enabledNow
    if (enabledNow) void runSync()
  }, [enabledNow, runSync])

  useEffect(() => {
    const pull = () => {
      if (document.visibilityState === 'visible') void runSync()
    }
    const flush = () => {
      persistNow()
      void runSync()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') pull()
      else flush()
    }
    // A dropped connection shows up immediately; the retry loops keep going
    // and the 'online' handler pushes everything that piled up.
    const gone = () => setStatus('offline')

    // An idle tab does not need a server round trip every seven seconds: the
    // interval doubles after each quiet poll and any interaction snaps it back.
    let delay = POLL_MS
    let timer = 0
    let stopped = false
    const schedule = () => {
      window.clearTimeout(timer)
      if (stopped) return
      timer = window.setTimeout(async () => {
        if (document.visibilityState === 'visible') {
          await runSync()
          delay = Math.min(delay * 2, MAX_POLL_MS)
        }
        schedule()
      }, delay)
    }
    const wake = () => {
      // Typing resets the cadence but does not add a request of its own; a
      // returning tab syncs straight away because its view may be stale.
      const wasSlow = delay > POLL_MS
      delay = POLL_MS
      if (wasSlow) pull()
      schedule()
    }
    const resume = () => {
      delay = POLL_MS
      pull()
      schedule()
    }

    schedule()
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    window.addEventListener('offline', gone)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    document.addEventListener('pointerdown', wake, { passive: true })
    document.addEventListener('keydown', wake)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('offline', gone)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      document.removeEventListener('pointerdown', wake)
      document.removeEventListener('keydown', wake)
    }
  }, [runSync, persistNow])

  return {
    notes,
    notebooks: bookRecords,
    status,
    syncedAt,
    pending,
    pendingNotes,
    error,
    conflictNotice,
    clearConflictNotice: () => setConflictNotice(''),
    createNote,
    updateNote,
    purgeNote,
    loadNote,
    createNotebook,
    renameNotebook,
    deleteNotebook,
    importData,
    syncNow: async () => {
      persistNow()
      return runSync()
    },
  }
}
