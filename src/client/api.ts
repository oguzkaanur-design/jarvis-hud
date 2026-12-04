import type {
  Attachment,
  BackupInfo,
  BackupOverview,
  BackupRestoreResult,
  BackupReport,
  BlockSyncResponse,
  InkStroke,
  Note,
  NoteVersion,
  NoteVersionSummary,
  Notebook,
  SavedBlock,
  SearchHit,
  SearchResponse,
  StorageAttachment,
  StorageInfo,
  SyncResponse,
} from '../shared/types'
import { searchNote } from './search'
import {
  STORAGE_BUCKET,
  fromNote,
  fromNotebook,
  getSupabase,
  sessionUser,
  toNote,
  toNotebook,
  type NoteRow,
  type NotebookRow,
} from './supabase'

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const TOKEN_KEY = 'murekkep.session.v1'

/**
 * Kept so older builds and cached tabs do not crash. The Supabase client owns
 * the session now; this only clears the legacy mirror.
 */
export function setSessionToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token)
    else window.localStorage.removeItem(TOKEN_KEY)
  } catch {
    // Storage can be unavailable; nothing depends on it any more.
  }
}

export function getSessionToken(): string | null {
  return null
}

/* -------------------------------- limits -------------------------------- */

const PULL_LIMIT = 200
const VERSION_LIMIT = 20
const VERSION_INTERVAL_MS = 60_000
const MAX_UPLOAD = 10 * 1024 * 1024
const STORAGE_LIMIT = 1024 * 1024 * 1024
const BACKUP_KEEP = 8

const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** Reading preferences are free-form JSON, shaped by the settings panel. */
type PrefsLike = Record<string, unknown>

/* ------------------------------- helpers -------------------------------- */

type SignedIn = {
  client: Awaited<ReturnType<typeof getSupabase>>
  uid: string
}

async function requireUser(): Promise<SignedIn> {
  const client = await getSupabase()
  const { data } = await client.auth.getUser()
  if (!data.user) throw new ApiError('Oturum sona ermiş. Yeniden giriş yap.', 401)
  return { client, uid: data.user.id }
}

async function readJson(init?: RequestInit): Promise<Record<string, unknown> | null> {
  if (!init || init.body === null || init.body === undefined) return null
  if (typeof init.body !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(init.body)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const text = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback

function parseNoteInput(raw: unknown): Note | null {
  if (!raw || typeof raw !== 'object') return null
  const input = raw as Record<string, unknown>
  const id = input.id
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null
  for (const key of ['title', 'body', 'folder'] as const)
    if (typeof input[key] !== 'string') return null
  if (!Array.isArray(input.tags) || !Array.isArray(input.ink)) return null
  for (const key of ['createdAt', 'updatedAt', 'rev'] as const)
    if (typeof input[key] !== 'number' || !Number.isFinite(input[key] as number))
      return null
  for (const key of ['pinned', 'archived', 'deleted'] as const)
    if (typeof input[key] !== 'boolean') return null
  return {
    id,
    title: input.title as string,
    body: input.body as string,
    tags: (input.tags as unknown[]).filter(
      (tag): tag is string => typeof tag === 'string',
    ),
    folder: input.folder as string,
    color: text(input.color, 'none') as Note['color'],
    ink: input.ink as InkStroke[],
    template: text(input.template, 'blank') as Note['template'],
    pageColor: text(input.pageColor, 'default') as Note['pageColor'],
    pinned: input.pinned as boolean,
    archived: input.archived as boolean,
    deleted: input.deleted as boolean,
    createdAt: input.createdAt as number,
    updatedAt: input.updatedAt as number,
    rev: input.rev as number,
  }
}

function parseNotebookInput(raw: unknown): Notebook | null {
  if (!raw || typeof raw !== 'object') return null
  const input = raw as Record<string, unknown>
  const id = input.id
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null
  if (typeof input.name !== 'string' || typeof input.deleted !== 'boolean')
    return null
  for (const key of ['createdAt', 'updatedAt'] as const)
    if (typeof input[key] !== 'number' || !Number.isFinite(input[key] as number))
      return null
  return {
    id,
    name: input.name.slice(0, 120),
    deleted: input.deleted,
    createdAt: input.createdAt as number,
    updatedAt: input.updatedAt as number,
  }
}

const flag = (raw: unknown, key: string): unknown =>
  raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined

const sameStoredNote = (row: NoteRow, note: Note): boolean =>
  row.title === note.title &&
  row.body === note.body &&
  JSON.stringify(row.tags ?? []) === JSON.stringify(note.tags) &&
  row.folder === note.folder &&
  row.color === note.color &&
  JSON.stringify(row.ink ?? []) === JSON.stringify(note.ink) &&
  row.template === note.template &&
  row.page_color === note.pageColor &&
  row.pinned === note.pinned &&
  row.archived === note.archived &&
  row.deleted === note.deleted

const textChanged = (row: NoteRow, note: Note): boolean =>
  row.title !== note.title ||
  row.body !== note.body ||
  JSON.stringify(row.tags ?? []) !== JSON.stringify(note.tags) ||
  row.folder !== note.folder

/** What public.sync_note() reports for a single note. */
type SyncNoteResult = {
  status: 'applied' | 'unchanged' | 'stale' | 'conflict' | 'missing'
  note?: NoteRow
  previous?: NoteRow | null
  copy?: NoteRow | null
  duplicate?: boolean
}

/**
 * The RPC payload. owner_sub is deliberately absent: the function takes the
 * owner from auth.uid() and never from the request body.
 */
const syncPayload = (note: Note, syncedAt: number) => ({
  id: note.id,
  title: note.title,
  body: note.body,
  tags: note.tags,
  folder: note.folder,
  color: note.color,
  ink: note.ink,
  template: note.template,
  page_color: note.pageColor,
  pinned: note.pinned,
  archived: note.archived,
  deleted: note.deleted,
  rev: note.rev,
  created_at: note.createdAt,
  updated_at: note.updatedAt,
  // The pull cursor is the request time, so the row must be stamped with it
  // rather than with the (possibly much older) edit time.
  synced_at: syncedAt,
})

async function checksum(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/* ------------------------------- accounts ------------------------------- */

async function signOut(): Promise<{ ok: true }> {
  const client = await getSupabase()
  await client.auth.signOut()
  setSessionToken(null)
  return { ok: true }
}

async function deleteAccount(): Promise<{ ok: true }> {
  const { client } = await requireUser()
  // Every page, so a heavy account cannot leave objects behind the 1,000-row cap.
  const ids = (await allAttachments(client)).map((row) => row.id)
  // Objects first, metadata second. A failed object delete stops the account
  // deletion with the rows still in place, so the same call can be retried;
  // deleting the rows first would strand the objects beyond reach.
  for (let index = 0; index < ids.length; index += 100) {
    const { error } = await client.storage
      .from(STORAGE_BUCKET)
      .remove(ids.slice(index, index + 100))
    if (error)
      throw new ApiError(
        'Ek dosyaları silinemedi; hesap silinmedi. Bağlantını kontrol edip tekrar dene.',
        502,
      )
  }
  const { error } = await client.rpc('delete_account')
  if (error) throw new ApiError(error.message, 400)
  await client.auth.signOut()
  return { ok: true }
}

/* -------------------------------- notes --------------------------------- */

async function syncNotes(payload: Record<string, unknown> | null): Promise<SyncResponse> {
  const { client, uid } = await requireUser()
  if (!payload) throw new ApiError('Geçersiz senkronizasyon isteği.', 400)
  const changesRaw = Array.isArray(payload.changes) ? payload.changes : null
  if (!changesRaw) throw new ApiError('Geçersiz senkronizasyon isteği.', 400)
  const notebooksRaw = Array.isArray(payload.notebooks) ? payload.notebooks : []
  const sinceRaw = payload.since
  const since =
    typeof sinceRaw === 'number' && Number.isFinite(sinceRaw) && sinceRaw > 0
      ? Math.floor(sinceRaw)
      : 0
  const now = Date.now()
  const applied: Note[] = []
  const conflicts: { noteId: string; kept: Note; copy: Note }[] = []
  const conflictIds = new Set<string>()
  const snapshots: NoteRow[] = []
  const writtenRev = new Map<string, number>()
  const forced = new Set<string>()
  const trimmed: { noteId: string; rev: number }[] = []

  for (const raw of changesRaw) {
    const input = parseNoteInput(raw)
    if (!input) throw new ApiError('Geçersiz not verisi.', 400)
    const forceVersion = flag(raw, 'forceVersion') === true
    const purge = input.deleted && flag(raw, 'purge') === true

    // Revision check and write are one transaction in Postgres. Two devices
    // that read the same revision can no longer both "win": the second one
    // gets the stored note back and its own text becomes a conflict copy.
    const { data, error } = await client.rpc('sync_note', {
      p_note: syncPayload(input, now),
      p_preserve_ink: flag(raw, 'inkChanged') === false,
      p_purge: purge,
    })
    if (error) {
      // A project that has not re-run schema.sql has no sync_note function.
      // Say what to do instead of leaking the PostgREST wording.
      if (/could not find the function|function .* does not exist/i.test(error.message))
        throw new ApiError(
          'Sunucu şeması güncel değil: supabase/schema.sql dosyasını yeniden çalıştır.',
          503,
        )
      // The revision guard refuses an equal or older revision written straight
      // to the table (a stale tab, or a restore racing another device). The
      // Postgres wording is English, so say what the user can do instead.
      if (error.code === '40001')
        throw new ApiError(
          'Not başka bir cihazda değişti; sayfayı yenileyip yeniden dene.',
          409,
        )
      throw new ApiError(error.message, 400)
    }
    const result = data as SyncNoteResult

    // A tombstone for a note this server never stored is not worth a row.
    if (result.status === 'missing') {
      applied.push({
        ...input,
        rev: Math.max(1, input.rev),
        createdAt: Math.min(input.createdAt, now),
        updatedAt: now,
      })
      continue
    }
    if (!result.note) throw new ApiError('Senkronizasyon yanıtı eksik.', 502)

    if (result.status === 'conflict') {
      if (!result.copy) throw new ApiError('Çakışma kopyası eksik.', 502)
      const kept = toNote(result.note)
      const copy = toNote(result.copy)
      conflictIds.add(copy.id)
      conflicts.push({ noteId: input.id, kept, copy })
      continue
    }

    if (result.status === 'unchanged' || result.status === 'stale') {
      // Nothing was written: the queue entry can be cleared and the stored
      // note (or the edit that won the race) replaces the local one.
      applied.push(toNote(result.note))
      continue
    }

    const note = toNote(result.note)
    applied.push(note)
    writtenRev.set(note.id, note.rev)
    if (result.previous && !input.deleted) {
      const previous = result.previous
      const snapshot = forceVersion
        ? !sameStoredNote(previous, note)
        : textChanged(previous, note)
      if (snapshot) {
        snapshots.push(previous)
        if (forceVersion) forced.add(previous.id)
      }
    }
    if (purge) trimmed.push({ noteId: note.id, rev: Number.MAX_SAFE_INTEGER })
  }

  if (snapshots.length) {
    const noteIds = [...new Set(snapshots.map((row) => row.id))]
    const { data: latest } = await client
      .from('note_versions')
      .select('note_id, created_at')
      .in('note_id', noteIds)
      .order('created_at', { ascending: false })
    const latestBy = new Map<string, number>()
    for (const row of (latest ?? []) as { note_id: string; created_at: number }[])
      if (!latestBy.has(row.note_id)) latestBy.set(row.note_id, row.created_at)

    const rows = snapshots
      .filter(
        (row) =>
          forced.has(row.id) ||
          now - (latestBy.get(row.id) ?? 0) >= VERSION_INTERVAL_MS,
      )
      .map((row) => ({
        id: crypto.randomUUID(),
        owner_sub: uid,
        note_id: row.id,
        rev: row.rev,
        title: row.title,
        body: row.body,
        tags: row.tags ?? [],
        folder: row.folder,
        color: row.color,
        ink: row.ink ?? [],
        template: row.template,
        page_color: row.page_color,
        created_at: row.updated_at,
      }))
    if (rows.length) await client.from('note_versions').insert(rows)
    for (const row of snapshots) {
      const rev = writtenRev.get(row.id)
      if (rev !== undefined)
        trimmed.push({ noteId: row.id, rev: Math.max(0, rev - VERSION_LIMIT) })
    }
  }

  for (const item of trimmed) {
    if (item.rev === Number.MAX_SAFE_INTEGER) {
      await client.from('note_versions').delete().eq('note_id', item.noteId)
      continue
    }
    await client
      .from('note_versions')
      .delete()
      .eq('note_id', item.noteId)
      .lt('rev', item.rev)
  }

  /* ------------------------------ notebooks ----------------------------- */

  const appliedNotebooks: Notebook[] = []
  const bookWrites: NotebookRow[] = []
  const bookIds = [
    ...new Set(
      notebooksRaw
        .map((raw) => (raw as { id?: unknown })?.id)
        .filter((id): id is string => typeof id === 'string'),
    ),
  ]
  const existingBooks = new Map<string, NotebookRow>()
  if (bookIds.length) {
    const { data } = await client
      .from('notebooks')
      .select('*')
      .in('id', bookIds)
    for (const row of (data ?? []) as NotebookRow[]) existingBooks.set(row.id, row)
  }
  for (const raw of notebooksRaw) {
    const input = parseNotebookInput(raw)
    if (!input) throw new ApiError('Geçersiz defter verisi.', 400)
    const row = existingBooks.get(input.id)
    if (!row && input.deleted) {
      appliedNotebooks.push({
        ...input,
        createdAt: Math.min(input.createdAt, now),
        updatedAt: now,
      })
      continue
    }
    const book: Notebook = {
      ...input,
      createdAt: row?.created_at ?? Math.min(input.createdAt, now),
      updatedAt: Math.max(now, (row?.updated_at ?? 0) + 1),
    }
    appliedNotebooks.push(book)
    bookWrites.push(fromNotebook(book, uid))
  }
  if (bookWrites.length) {
    const { error } = await client
      .from('notebooks')
      .upsert(bookWrites, { onConflict: 'id,owner_sub' })
    if (error) throw new ApiError(error.message, 400)
  }

  /* -------------------------------- pull -------------------------------- */

  const { data: pulledBooks } = await client
    .from('notebooks')
    .select('*')
    .gt('updated_at', since)
    .lte('updated_at', now)
    .order('updated_at', { ascending: true })
    .limit(PULL_LIMIT + 1)
  const { data: pulled, error: pullError } = await client
    .from('notes')
    .select('*')
    .gt('updated_at', since)
    .lte('updated_at', now)
    .order('updated_at', { ascending: true })
    .limit(PULL_LIMIT + 1)
  if (pullError) throw new ApiError(pullError.message, 400)

  const rows = ((pulled ?? []) as NoteRow[]).slice(0, PULL_LIMIT)
  const hasMore = (pulled ?? []).length > PULL_LIMIT
  const notes = rows.map(toNote).filter((note) => !conflictIds.has(note.id))

  return {
    notes,
    applied,
    conflicts,
    notebooks: ((pulledBooks ?? []) as NotebookRow[])
      .slice(0, PULL_LIMIT)
      .map(toNotebook),
    appliedNotebooks,
    cursor: hasMore ? (notes[notes.length - 1]?.updatedAt ?? now) : now,
    hasMore,
  }
}

async function loadNote(id: string): Promise<{ note: Note }> {
  if (!ID_PATTERN.test(id))
    throw new ApiError('Geçersiz not kimliği.', 400)
  const { client } = await requireUser()
  const { data } = await client.from('notes').select('*').eq('id', id).maybeSingle()
  if (!data || (data as NoteRow).deleted)
    throw new ApiError('Not bulunamadı.', 404)
  return { note: toNote(data as NoteRow) }
}

/* -------------------------------- blocks -------------------------------- */

type BlockRow = {
  id: string
  name: string
  text: string
  deleted: boolean
  created_at: number
  updated_at: number
}

const toBlock = (row: BlockRow): SavedBlock => ({
  id: row.id,
  name: row.name,
  text: row.text,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

async function listBlocks(client: SignedIn['client']): Promise<SavedBlock[]> {
  const { data, error } = await client
    .from('blocks')
    .select('id, name, text, deleted, created_at, updated_at')
    .eq('deleted', false)
    .order('updated_at', { ascending: false })
    .limit(500)
  if (error) throw new ApiError(error.message, 400)
  return ((data ?? []) as BlockRow[]).map(toBlock)
}

async function syncBlocks(
  payload: Record<string, unknown> | null,
): Promise<BlockSyncResponse> {
  const { client, uid } = await requireUser()
  const raw = payload?.changes
  if (!Array.isArray(raw)) throw new ApiError('Geçersiz blok verisi.', 400)
  const rows: BlockRow[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const change = item as Record<string, unknown>
    const id = change.id
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) continue
    if (typeof change.text !== 'string' || typeof change.name !== 'string')
      continue
    rows.push({
      id,
      name: change.name.slice(0, 120),
      text: change.text,
      deleted: change.deleted === true,
      created_at:
        typeof change.createdAt === 'number' ? change.createdAt : Date.now(),
      updated_at:
        typeof change.updatedAt === 'number' ? change.updatedAt : Date.now(),
    })
  }
  if (rows.length) {
    const inserts = rows.map((row) => ({ ...row, owner_sub: uid }))
    const { error } = await client
      .from('blocks')
      .upsert(inserts, { onConflict: 'id,owner_sub' })
    if (error) throw new ApiError(error.message, 400)
  }
  return { blocks: await listBlocks(client) }
}

/* -------------------------------- search -------------------------------- */

type Cache = { at: number; notes: Note[] }
let searchCache: Cache | null = null

async function allNotes(client: SignedIn['client']): Promise<Note[]> {
  if (searchCache && Date.now() - searchCache.at < 20_000) return searchCache.notes
  const { data, error } = await client
    .from('notes')
    .select('*')
    .eq('deleted', false)
    .order('updated_at', { ascending: false })
    .limit(2000)
  if (error) throw new ApiError(error.message, 400)
  const notes = ((data ?? []) as NoteRow[]).map(toNote)
  searchCache = { at: Date.now(), notes }
  return notes
}

export function forgetSearchCache(): void {
  searchCache = null
}

async function searchNotes(
  payload: Record<string, unknown> | null,
): Promise<SearchResponse> {
  const { client } = await requireUser()
  const started = performance.now()
  const query = text(payload?.q)
  const folder = text(payload?.folder)
  const tag = text(payload?.tag)
  const onlyTitle = payload?.onlyTitle === true
  const limit =
    typeof payload?.limit === 'number' && payload.limit > 0
      ? Math.min(200, Math.floor(payload.limit))
      : 40

  const notes = await allNotes(client)
  const pool = notes.filter((note) => {
    if (folder && note.folder !== folder) return false
    if (tag && !note.tags.includes(tag)) return false
    return true
  })

  const hits: SearchHit[] = []
  for (const note of pool) {
    const result = searchNote(note, query, 3, onlyTitle)
    if (!result) continue
    hits.push({
      noteId: note.id,
      title: note.title,
      folder: note.folder,
      tags: note.tags,
      archived: note.archived,
      updatedAt: note.updatedAt,
      snippet: result.snippet,
      snippetRanges: result.snippetRanges,
      titleRanges: result.titleRanges,
      why:
        result.field === 'tags'
          ? 'tag'
          : result.field === 'folder'
            ? 'folder'
            : result.field,
      score: result.score,
    })
  }
  hits.sort((left, right) => right.score - left.score)
  return {
    query,
    hits: hits.slice(0, limit),
    total: hits.length,
    scanned: pool.length,
    took: Math.round(performance.now() - started),
    relaxed: false,
  }
}

/* ------------------------------ attachments ----------------------------- */

type AttachmentRow = {
  id: string
  owner_sub: string
  note_id: string
  name: string
  mime: string
  size: number
  created_at: number
}

const toAttachment = (row: AttachmentRow): Attachment => ({
  id: row.id,
  noteId: row.note_id,
  name: row.name,
  mime: row.mime,
  size: row.size,
  createdAt: row.created_at,
})

async function listAttachments(noteId: string): Promise<{ attachments: Attachment[] }> {
  const { client } = await requireUser()
  const { data, error } = await client
    .from('attachments')
    .select('*')
    .eq('note_id', noteId)
    .order('created_at', { ascending: true })
  if (error) throw new ApiError(error.message, 400)
  return { attachments: ((data ?? []) as AttachmentRow[]).map(toAttachment) }
}

async function uploadAttachment(
  noteId: string,
  init?: RequestInit,
): Promise<{ attachment: Attachment }> {
  const { client, uid } = await requireUser()
  const body = init?.body
  if (!(body instanceof File)) throw new ApiError('Dosya okunamadı.', 400)
  if (body.size > MAX_UPLOAD)
    throw new ApiError('Dosya 10 MB sınırını aşıyor.', 413)
  const header = new Headers(init?.headers).get('X-File-Name')
  let name = body.name || 'dosya'
  if (header) {
    try {
      name = decodeURIComponent(header)
    } catch {
      name = header
    }
  }
  const mime = body.type || 'application/octet-stream'
  const id = crypto.randomUUID()
  const row: AttachmentRow = {
    id,
    owner_sub: uid,
    note_id: noteId,
    name: name.slice(0, 200),
    mime,
    size: body.size,
    created_at: Date.now(),
  }
  // The storage policy only accepts an object whose id belongs to an
  // attachment row of this user, so the row goes in first.
  const { error: metaError } = await client.from('attachments').insert(row)
  if (metaError) throw new ApiError(metaError.message, 400)
  const { error: uploadError } = await client.storage
    .from(STORAGE_BUCKET)
    .upload(id, body, { contentType: mime, upsert: false })
  if (uploadError) {
    // A timeout can fail after the object was written. Delete the object while
    // its row still exists, because the storage delete policy needs that row;
    // only then remove the row. A failed cleanup keeps the row so the object
    // stays reachable and deletable instead of becoming an orphan.
    const { error: cleanupError } = await client
      .storage
      .from(STORAGE_BUCKET)
      .remove([id])
    if (cleanupError)
      throw new ApiError(
        `Dosya yüklenemedi ve yarım kalan nesne temizlenemedi: ${uploadError.message} / ${cleanupError.message}`,
        400,
      )
    const { error: rollbackError } = await client
      .from('attachments')
      .delete()
      .eq('id', id)
    if (rollbackError)
      throw new ApiError(
        `Dosya yüklenemedi ve kayıt temizlenemedi: ${uploadError.message} / ${rollbackError.message}`,
        400,
      )
    throw new ApiError(uploadError.message, 400)
  }
  return { attachment: toAttachment(row) }
}

async function removeAttachment(id: string): Promise<{ ok: true }> {
  const { client } = await requireUser()
  // The object needs its metadata row for the storage delete policy, so it is
  // removed while the row still exists. A failed delete keeps both for a retry.
  const { error: storageError } = await client.storage
    .from(STORAGE_BUCKET)
    .remove([id])
  if (storageError)
    throw new ApiError(
      'Dosya silinemedi; bağlantını kontrol edip tekrar dene.',
      502,
    )
  const { error } = await client.from('attachments').delete().eq('id', id)
  if (error) throw new ApiError(error.message, 400)
  return { ok: true }
}

type LiveNote = { id: string; title: string; deleted: boolean }

/** Matches the cleanup below and the settings text: younger files are kept. */
const ORPHAN_GRACE_MS = 10 * 60_000

type AttachmentListRow = Pick<
  AttachmentRow,
  'id' | 'note_id' | 'name' | 'mime' | 'size' | 'created_at'
>

/** Every attachment, page by page; PostgREST caps one select at 1,000 rows. */
async function allAttachments(
  client: SignedIn['client'],
): Promise<AttachmentListRow[]> {
  const rows: AttachmentListRow[] = []
  const seen = new Set<string>()
  let from = 0
  for (;;) {
    const { data, error } = await client
      .from('attachments')
      .select('id, note_id, name, mime, size, created_at')
      .order('id', { ascending: true })
      .range(from, from + 999)
    if (error) throw new ApiError(error.message, 400)
    const page = (data ?? []) as AttachmentListRow[]
    const fresh = page.filter((row) => !seen.has(row.id))
    for (const row of fresh) {
      seen.add(row.id)
      rows.push(row)
    }
    if (page.length === 0 || fresh.length === 0) break
    // Advance by what actually came back, not by the requested size: a
    // project with a lower PostgREST row cap must not skip the next page.
    from += page.length
  }
  return rows
}

/**
 * Resolves only the notes these attachments point at, in id chunks. Listing
 * every note would hit the same 1,000-row cap and make live notes look gone.
 */
async function notesById(
  client: SignedIn['client'],
  ids: string[],
): Promise<Map<string, LiveNote>> {
  const notes = new Map<string, LiveNote>()
  const unique = Array.from(new Set(ids))
  for (let index = 0; index < unique.length; index += 100) {
    const { data, error } = await client
      .from('notes')
      .select('id, title, deleted')
      .in('id', unique.slice(index, index + 100))
    if (error) throw new ApiError(error.message, 400)
    for (const note of (data ?? []) as LiveNote[]) notes.set(note.id, note)
  }
  return notes
}

async function storageReport(): Promise<StorageInfo> {
  const { client } = await requireUser()
  const rows = await allAttachments(client)
  const live = await notesById(client, rows.map((row) => row.note_id))
  const cutoff = Date.now() - ORPHAN_GRACE_MS

  let bytes = 0
  let orphanBytes = 0
  let orphans = 0
  const largest: StorageAttachment[] = []
  for (const row of rows) {
    bytes += row.size
    const note = live.get(row.note_id)
    // A file uploaded before its note has synced is not an orphan yet.
    const noteDeleted = (!note || note.deleted) && row.created_at < cutoff
    if (noteDeleted) {
      orphans += 1
      orphanBytes += row.size
    }
    largest.push({
      id: row.id,
      noteId: row.note_id,
      name: row.name,
      mime: row.mime,
      size: row.size,
      createdAt: row.created_at,
      noteTitle: note?.title ?? '',
      noteDeleted,
    })
  }
  return {
    count: rows.length,
    bytes,
    limitBytes: STORAGE_LIMIT,
    orphans: { count: orphans, bytes: orphanBytes },
    cutoff: Date.now(),
    largest: largest
      .sort((left, right) => right.size - left.size)
      .slice(0, 12),
  }
}

async function removeOrphans(): Promise<{ removed: number; bytes: number }> {
  const { client } = await requireUser()
  const rows = await allAttachments(client)
  // A note can exist only on this device for a few minutes before its first
  // sync; deleting its attachment that early loses a file the note still shows.
  const cutoff = Date.now() - ORPHAN_GRACE_MS
  const candidates = rows.filter((row) => row.created_at < cutoff)
  if (!candidates.length) return { removed: 0, bytes: 0 }
  const live = await notesById(client, candidates.map((row) => row.note_id))
  const targets = candidates.filter(
    (row) => live.get(row.note_id)?.deleted !== false,
  )
  if (!targets.length) return { removed: 0, bytes: 0 }
  const ids = targets.map((row) => row.id)
  for (let index = 0; index < ids.length; index += 100) {
    const { error } = await client.storage
      .from(STORAGE_BUCKET)
      .remove(ids.slice(index, index + 100))
    if (error)
      throw new ApiError(
        'Bazı dosyalar silinemedi; bağlantını kontrol edip tekrar dene.',
        502,
      )
  }
  for (let index = 0; index < ids.length; index += 100) {
    const { error: deleteError } = await client
      .from('attachments')
      .delete()
      .in('id', ids.slice(index, index + 100))
    if (deleteError) throw new ApiError(deleteError.message, 400)
  }
  return {
    removed: targets.length,
    bytes: targets.reduce((sum, row) => sum + row.size, 0),
  }
}

/* -------------------------------- prefs --------------------------------- */

async function readPrefs(): Promise<{ prefs: PrefsLike | null }> {
  const client = await getSupabase()
  const { data } = await client.auth.getUser()
  if (!data.user) return { prefs: null }
  const { data: row } = await client
    .from('user_prefs')
    .select('prefs')
    .maybeSingle()
  return { prefs: (row?.prefs as PrefsLike | undefined) ?? null }
}

async function writePrefs(init?: RequestInit): Promise<{ ok: true }> {
  const { client, uid } = await requireUser()
  const raw = init?.body
  if (typeof raw !== 'string') throw new ApiError('Geçersiz tercih verisi.', 400)
  let prefs: unknown
  try {
    prefs = JSON.parse(raw)
  } catch {
    throw new ApiError('Geçersiz tercih verisi.', 400)
  }
  const { error } = await client
    .from('user_prefs')
    .upsert(
      { owner_sub: uid, prefs, updated_at: Date.now() },
      { onConflict: 'owner_sub' },
    )
  if (error) throw new ApiError(error.message, 400)
  return { ok: true }
}

/* ------------------------------- versions ------------------------------- */

const words = (body: string): number =>
  body.trim() ? body.trim().split(/\s+/).length : 0

async function listVersions(noteId: string): Promise<{ versions: NoteVersionSummary[] }> {
  const { client } = await requireUser()
  const { data, error } = await client
    .from('note_versions')
    .select('*')
    .eq('note_id', noteId)
    .order('rev', { ascending: false })
    .limit(VERSION_LIMIT)
  if (error) throw new ApiError(error.message, 400)
  const versions = ((data ?? []) as VersionRow[]).map((row) => ({
    id: row.id,
    rev: row.rev,
    createdAt: row.created_at,
    title: row.title,
    excerpt: row.body
      .replace(/[#>*_`~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120),
    words: words(row.body),
    strokes: Array.isArray(row.ink) ? row.ink.length : 0,
    folder: row.folder,
  }))
  return { versions }
}

type VersionRow = {
  id: string
  note_id: string
  rev: number
  title: string
  body: string
  tags: string[] | null
  folder: string
  color: string
  ink: InkStroke[] | null
  template: string
  page_color: string
  created_at: number
}

async function readVersion(versionId: string): Promise<{ version: NoteVersion }> {
  const { client } = await requireUser()
  const { data, error } = await client
    .from('note_versions')
    .select('*')
    .eq('id', versionId)
    .maybeSingle()
  if (error || !data) throw new ApiError('Sürüm bulunamadı.', 404)
  const row = data as VersionRow
  return {
    version: {
      id: row.id,
      rev: row.rev,
      createdAt: row.created_at,
      title: row.title,
      excerpt: '',
      words: words(row.body),
      strokes: Array.isArray(row.ink) ? row.ink.length : 0,
      folder: row.folder,
      body: row.body,
      tags: row.tags ?? [],
      color: row.color as Note['color'],
      ink: row.ink ?? [],
      template: row.template as Note['template'],
      pageColor: row.page_color as Note['pageColor'],
    },
  }
}

/* -------------------------------- backups ------------------------------- */

type BackupRow = {
  id: string
  week: string
  kind: 'auto' | 'manual'
  checksum: string
  note_count: number
  notebook_count: number
  size: number
  created_at: number
  data: { notes: Note[]; notebooks: Notebook[] } | null
}

const toBackupInfo = (row: BackupRow): BackupInfo => ({
  id: row.id,
  week: row.week,
  kind: row.kind,
  createdAt: row.created_at,
  noteCount: row.note_count,
  notebookCount: row.notebook_count,
  size: row.size,
})

function isoWeek(date: Date): string {
  const target = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  )
  const day = target.getUTCDay() || 7
  target.setUTCDate(target.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1))
  const week = Math.ceil(
    ((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  )
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

async function createBackup(kind: 'auto' | 'manual'): Promise<BackupInfo | null> {
  const { client, uid } = await requireUser()
  if (kind === 'auto') {
    const week = isoWeek(new Date())
    const { data: existing } = await client
      .from('backups')
      .select('id')
      .eq('week', week)
      .eq('kind', 'auto')
      .maybeSingle()
    if (existing) return null
  }
  const [{ data: notes }, { data: books }] = await Promise.all([
    client.from('notes').select('*').eq('deleted', false).limit(5000),
    client.from('notebooks').select('*').eq('deleted', false).limit(500),
  ])
  const payload = {
    version: 1 as const,
    createdAt: Date.now(),
    notes: ((notes ?? []) as NoteRow[]).map(toNote),
    notebooks: ((books ?? []) as NotebookRow[]).map(toNotebook),
  }
  const encoded = JSON.stringify(payload)
  const row: Omit<BackupRow, 'data'> = {
    id: crypto.randomUUID(),
    week: isoWeek(new Date()),
    kind,
    checksum: await checksum(encoded),
    note_count: payload.notes.length,
    notebook_count: payload.notebooks.length,
    size: new TextEncoder().encode(encoded).length,
    created_at: Date.now(),
  }
  const { error } = await client
    .from('backups')
    .insert({ ...row, owner_sub: uid, key: 'db', data: payload })
  if (error) throw new ApiError(error.message, 400)

  const { data: all } = await client
    .from('backups')
    .select('id, created_at')
    .order('created_at', { ascending: false })
  const stale = (all ?? []).slice(BACKUP_KEEP).map((item) => item.id as string)
  if (stale.length) await client.from('backups').delete().in('id', stale)
  return toBackupInfo({ ...row, data: null })
}

async function backupOverview(): Promise<BackupOverview> {
  const { client } = await requireUser()
  await createBackup('auto').catch(() => null)
  const { data, error } = await client
    .from('backups')
    .select('id, week, kind, checksum, note_count, notebook_count, size, created_at')
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw new ApiError(error.message, 400)
  const rows = (data ?? []) as BackupRow[]
  const backups = rows.map(toBackupInfo)
  const lastBackupAt = backups[0]?.createdAt ?? null
  return {
    backups,
    lastBackupAt,
    nextDueAt: lastBackupAt ? lastBackupAt + 7 * 86_400_000 : Date.now(),
    lastAttemptAt: lastBackupAt,
    lastError: '',
    overdue: !lastBackupAt || Date.now() - lastBackupAt > 7 * 86_400_000,
    weekly: true,
    keep: BACKUP_KEEP,
  }
}

async function loadBackupRow(id: string): Promise<BackupRow> {
  const { client } = await requireUser()
  const { data, error } = await client
    .from('backups')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) throw new ApiError('Yedek bulunamadı.', 404)
  return data as BackupRow
}

async function verifyBackup(id: string): Promise<{ report: BackupReport }> {
  const row = await loadBackupRow(id)
  const payload = row.data ?? { notes: [], notebooks: [] }
  const checksumOk = (await checksum(JSON.stringify(payload))) === row.checksum
  const missingAttachments = 0
  const warnings: string[] = []
  if (!checksumOk) warnings.push('Yedeğin sağlama toplamı tutmuyor.')
  return {
    report: {
      ok: checksumOk,
      backup: toBackupInfo(row),
      checksumOk,
      counts: {
        notes: payload.notes.length,
        notebooks: payload.notebooks.length,
        attachments: 0,
        notesWouldRestore: payload.notes.length,
        notesKept: 0,
        notebooksWouldRestore: payload.notebooks.length,
        notebooksKept: 0,
        missingAttachments,
      },
      warnings,
      checkedAt: Date.now(),
    },
  }
}

async function restoreBackup(id: string): Promise<{ result: BackupRestoreResult }> {
  const row = await loadBackupRow(id)
  const { client, uid } = await requireUser()
  const payload = row.data ?? { notes: [], notebooks: [] }
  let notesRestored = 0
  let notesKept = 0
  const now = Date.now()

  const ids = payload.notes.map((note) => note.id)
  const existing = new Map<string, NoteRow>()
  if (ids.length) {
    const { data } = await client.from('notes').select('*').in('id', ids)
    for (const item of (data ?? []) as NoteRow[]) existing.set(item.id, item)
  }
  const writes: NoteRow[] = []
  for (const note of payload.notes) {
    const row2 = existing.get(note.id)
    if (row2 && row2.updated_at >= note.updatedAt) {
      notesKept += 1
      continue
    }
    notesRestored += 1
    writes.push(
      fromNote(
        {
          ...note,
          rev: Math.max(note.rev, (row2?.rev ?? 0) + 1, 1),
          updatedAt: Math.max(now, (row2?.updated_at ?? 0) + 1),
        },
        uid,
      ),
    )
  }
  if (writes.length) {
    const { error } = await client
      .from('notes')
      .upsert(writes, { onConflict: 'id,owner_sub' })
    // A note can change on another device between the select above and this
    // write; the revision guard refuses it. Reporting a partial restore as
    // success would promise notes that never came back.
    if (error)
      throw new ApiError(
        error.code === '40001'
          ? 'Geri yükleme sırasında not başka bir cihazda değişti; sayfayı yenileyip yeniden dene.'
          : 'Geri yükleme yazılamadı; sayfayı yenileyip yeniden dene.',
        error.code === '40001' ? 409 : 400,
      )
  }

  const bookIds = payload.notebooks.map((book) => book.id)
  const existingBooks = new Map<string, NotebookRow>()
  if (bookIds.length) {
    const { data } = await client.from('notebooks').select('*').in('id', bookIds)
    for (const item of (data ?? []) as NotebookRow[])
      existingBooks.set(item.id, item)
  }
  const bookWrites: NotebookRow[] = []
  let notebooksRestored = 0
  let notebooksKept = 0
  for (const book of payload.notebooks) {
    const current = existingBooks.get(book.id)
    if (current && current.updated_at >= book.updatedAt) {
      notebooksKept += 1
      continue
    }
    notebooksRestored += 1
    bookWrites.push(
      fromNotebook(
        {
          ...book,
          updatedAt: Math.max(now, (current?.updated_at ?? 0) + 1),
        },
        uid,
      ),
    )
  }
  if (bookWrites.length) {
    const { error } = await client
      .from('notebooks')
      .upsert(bookWrites, { onConflict: 'id,owner_sub' })
    if (error)
      throw new ApiError(
        'Defterler yazılamadı; sayfayı yenileyip yeniden dene.',
        400,
      )
  }

  forgetSearchCache()
  return {
    result: {
      backupId: row.id,
      notesRestored,
      notesKept,
      notebooksRestored,
      notebooksKept,
      restoredAt: now,
    },
  }
}

/* -------------------------------- legacy -------------------------------- */

export type LegacyExport = {
  notes: unknown[]
  notebooks: unknown[]
  tables: string[]
  scanned: number
}

/** Pulls the pre-Supabase notes out of the old D1 database, once. */
async function legacyExport(): Promise<LegacyExport> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ApiError('Oturum sona ermiş. Yeniden giriş yap.', 401)
  const response = await fetch('/api/legacy/export', {
    headers: { Authorization: `Bearer ${token}`, accept: 'application/json' },
  })
  const payload = (await response.json().catch(() => null)) as
    | (Partial<LegacyExport> & { error?: string })
    | null
  if (!response.ok)
    throw new ApiError(
      payload?.error ?? 'Eski notlar okunamadı.',
      response.status,
    )
  return {
    notes: Array.isArray(payload?.notes) ? payload.notes : [],
    notebooks: Array.isArray(payload?.notebooks) ? payload.notebooks : [],
    tables: Array.isArray(payload?.tables)
      ? payload.tables.filter(
          (table): table is string => typeof table === 'string',
        )
      : [],
    scanned: typeof payload?.scanned === 'number' ? payload.scanned : 0,
  }
}

/* ------------------------------- dispatch ------------------------------- */

/**
 * Routes only the Worker can answer; the Gemini key never reaches the browser.
 */
async function callWorker(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init)
  const payload = (await response.json().catch(() => null)) as {
    error?: string
  } | null
  if (!response.ok)
    throw new ApiError(payload?.error ?? 'İstek tamamlanamadı.', response.status)
  return payload
}

async function route(path: string, init?: RequestInit): Promise<unknown> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const url = new URL(path, window.location.origin)
  const pathname = url.pathname

  if (pathname === '/api/health') return { ok: true }
  if (pathname === '/api/config')
    throw new ApiError('Yapılandırma istemci tarafından okunur.', 400)
  if (pathname === '/api/ai/edit' && method === 'POST')
    return callWorker(path, init)
  if (pathname === '/api/ai/ask' && method === 'POST')
    return callWorker(path, init)
  if (pathname === '/api/legacy/export') return legacyExport()

  if (pathname === '/api/auth/me') return { user: await sessionUser() }
  if (pathname === '/api/auth/signout') return signOut()
  if (pathname === '/api/auth/totp') return { enabled: false }
  if (pathname === '/api/auth/account/delete') return deleteAccount()
  if (
    pathname === '/api/auth/password' ||
    pathname === '/api/auth/forgot' ||
    pathname === '/api/auth/reset/inspect' ||
    pathname === '/api/auth/reset' ||
    pathname === '/api/auth/sessions' ||
    pathname === '/api/auth/sessions/revoke' ||
    pathname === '/api/auth/sessions/revoke-others' ||
    pathname.startsWith('/api/auth/totp/') ||
    pathname === '/api/auth/signup' ||
    pathname === '/api/auth/signin'
  )
    throw new ApiError(
      'Bu özellik artık kullanılmıyor.',
      410,
    )

  if (pathname === '/api/sync' && method === 'POST')
    return syncNotes(await readJson(init))

  if (pathname === '/api/blocks') {
    const { client } = await requireUser()
    return { blocks: await listBlocks(client) }
  }
  if (pathname === '/api/blocks/sync' && method === 'POST')
    return syncBlocks(await readJson(init))

  const noteMatch = pathname.match(/^\/api\/notes\/([^/]+)(\/versions)?$/)
  if (noteMatch) {
    const noteId = decodeURIComponent(noteMatch[1]!)
    if (noteMatch[2]) return listVersions(noteId)
    return loadNote(noteId)
  }
  const versionMatch = pathname.match(/^\/api\/notes\/([^/]+)\/versions\/([^/]+)$/)
  if (versionMatch) return readVersion(decodeURIComponent(versionMatch[2]!))

  if (pathname === '/api/search' && method === 'POST')
    return searchNotes(await readJson(init))

  if (pathname === '/api/attachments' && method === 'GET')
    return listAttachments(url.searchParams.get('noteId') ?? '')
  // Before the :id route, which would otherwise read "orphans" as an id.
  if (pathname === '/api/attachments/orphans' && method === 'DELETE')
    return removeOrphans()
  const uploadMatch = pathname.match(/^\/api\/attachments\/([^/]+)$/)
  if (uploadMatch) {
    const id = decodeURIComponent(uploadMatch[1]!)
    if (method === 'POST') return uploadAttachment(id, init)
    if (method === 'DELETE') return removeAttachment(id)
  }
  if (pathname === '/api/storage') return storageReport()

  if (pathname === '/api/prefs') {
    if (method === 'PUT') return writePrefs(init)
    return readPrefs()
  }

  if (pathname === '/api/errors' && method === 'POST') return reportErrors(init)

  if (pathname === '/api/backups') {
    if (method === 'POST') {
      const info = await createBackup('manual')
      if (info) forgetSearchCache()
      return { backup: info }
    }
    return backupOverview()
  }
  const backupAction = pathname.match(
    /^\/api\/backups\/([^/]+)\/(verify|restore)$/,
  )
  if (backupAction) {
    const id = decodeURIComponent(backupAction[1]!)
    return backupAction[2] === 'verify' ? verifyBackup(id) : restoreBackup(id)
  }

  throw new ApiError('Bilinmeyen istek.', 404)
}

async function reportErrors(init?: RequestInit): Promise<{ ok: true }> {
  const client = await getSupabase()
  const { data } = await client.auth.getUser()
  const body = await readJson(init)
  if (!data.user || !body) return { ok: true }
  await client.from('client_errors').insert({
    id: crypto.randomUUID(),
    owner_sub: data.user.id,
    kind: text(body.kind, 'error').slice(0, 40),
    message: text(body.message, '').slice(0, 300),
    detail: text(body.detail, '').slice(0, 3000),
    route: text(body.route, '').slice(0, 200),
    agent:
      typeof navigator === 'undefined' ? '' : navigator.userAgent.slice(0, 300),
    created_at: Date.now(),
  })
  return { ok: true }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return (await route(path, init)) as T
  } catch (cause) {
    if (cause instanceof ApiError) throw cause
    const message =
      cause instanceof Error ? cause.message : 'İstek tamamlanamadı.'
    throw new ApiError(message, 0)
  }
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
