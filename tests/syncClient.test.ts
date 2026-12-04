import { afterAll, expect, mock, test } from 'bun:test'
import type { Note, SyncResponse } from '../src/shared/types'
import type { NoteRow } from '../src/client/supabase'

/**
 * The browser half of the sync contract: one atomic RPC per changed note, no
 * direct upsert of the revision it read, and the same SyncResponse shape
 * useNotes.ts already consumes.
 */

const USER = '11111111-1111-1111-1111-111111111111'

type RpcResult = {
  status: 'applied' | 'unchanged' | 'stale' | 'conflict' | 'missing'
  note?: NoteRow
  previous?: NoteRow | null
  copy?: NoteRow | null
  duplicate?: boolean
}

const rpcCalls: { name: string; args: Record<string, unknown> }[] = []
const tables: string[] = []
let rpcResults: RpcResult[] = []
let pullRows: NoteRow[] = []
let rpcError: { message: string } | null = null

const fakeClient = {
  auth: {
    getUser: async () => ({ data: { user: { id: USER } } }),
  },
  rpc: async (name: string, args: Record<string, unknown>) => {
    rpcCalls.push({ name, args })
    return { data: rpcError ? null : rpcResults.shift(), error: rpcError }
  },
  from(table: string) {
    tables.push(table)
    const chain: Record<string, unknown> = {
      select: () => chain,
      in: () => chain,
      order: () => chain,
      gt: () => chain,
      lte: () => chain,
      eq: () => chain,
      lt: () => chain,
      delete: () => chain,
      limit: async () => ({ data: pullRows, error: null }),
      insert: async () => ({ data: null, error: null }),
      upsert: () => {
        throw new Error('notes tablosuna doğrudan upsert yapılmamalı')
      },
      // Queries that end at .order() (note version history) are awaited.
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: [], error: null }),
    }
    return chain
  },
}

const supabaseModule = await import('../src/client/supabase')
mock.module('../src/client/supabase', () => ({
  ...supabaseModule,
  getSupabase: async () => fakeClient,
}))

// api.ts checks the page origin before it routes a request.
;(globalThis as unknown as { window: unknown }).window = {
  location: { origin: 'https://murekkep.test' },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}

const { api } = await import('../src/client/api')

afterAll(() => {
  mock.restore()
  // PGlite (and any other environment sniffing) must see Node again.
  delete (globalThis as unknown as { window?: unknown }).window
})

const NOTE_ID = 'note-client-01'

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: NOTE_ID,
    title: 'Toplantı',
    body: 'yerel metin',
    tags: [],
    folder: '',
    color: 'none',
    ink: [],
    template: 'blank',
    pageColor: 'default',
    pinned: false,
    archived: false,
    deleted: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_001_000,
    rev: 2,
    ...overrides,
  }
}

function row(overrides: Partial<NoteRow> = {}): NoteRow {
  const source = note()
  return {
    id: source.id,
    owner_sub: USER,
    title: source.title,
    body: source.body,
    tags: source.tags,
    folder: source.folder,
    color: source.color,
    ink: source.ink,
    template: source.template,
    page_color: source.pageColor,
    pinned: source.pinned,
    archived: source.archived,
    deleted: source.deleted,
    rev: source.rev,
    created_at: source.createdAt,
    updated_at: source.updatedAt,
    ...overrides,
  }
}

async function sync(changes: Note[]): Promise<SyncResponse> {
  rpcCalls.length = 0
  tables.length = 0
  return api<SyncResponse>('/api/sync', {
    method: 'POST',
    body: JSON.stringify({ since: 0, protocol: 2, changes }),
  })
}

test('a change goes through sync_note and its applied revision comes back', async () => {
  rpcResults = [
    { status: 'applied', note: row({ body: 'sunucu metni', rev: 3 }), previous: row() },
  ]
  pullRows = []

  const response = await sync([note()])

  expect(rpcCalls).toHaveLength(1)
  expect(rpcCalls[0]?.name).toBe('sync_note')
  expect(rpcCalls[0]?.args.p_purge).toBe(false)
  expect(rpcCalls[0]?.args.p_preserve_ink).toBe(false)
  // The owner is not part of the request; the function reads auth.uid().
  expect(rpcCalls[0]?.args.p_note).not.toHaveProperty('owner_sub')
  expect(rpcCalls[0]?.args.p_note).toMatchObject({
    id: NOTE_ID,
    rev: 2,
    updated_at: 1_700_000_001_000,
    page_color: 'default',
  })
  // The request clock, not the edit clock, stamps the row for the pull cursor.
  const sent = rpcCalls[0]?.args.p_note as Record<string, unknown>
  expect(typeof sent.synced_at).toBe('number')
  expect(Number(sent.synced_at)).toBeGreaterThan(1_700_000_001_000)

  expect(response.applied).toHaveLength(1)
  expect(response.applied[0]?.rev).toBe(3)
  expect(response.applied[0]?.body).toBe('sunucu metni')
  expect(response.conflicts).toEqual([])
  // No direct write to the notes table: the pull still runs through REST.
  expect(tables).toContain('notes')
})

test('a text-only save asks the function to keep the stored drawing', async () => {
  rpcResults = [{ status: 'applied', note: row({ rev: 3 }) }]
  pullRows = []

  const payload = note()
  const change = { ...payload, inkChanged: false } as Note & { inkChanged: boolean }
  await sync([change])

  expect(rpcCalls[0]?.args.p_preserve_ink).toBe(true)
  expect((rpcCalls[0]?.args.p_note as { ink: unknown[] }).ink).toEqual([])
})

test('a conflict response keeps the server note and surfaces the copy', async () => {
  const copy = row({
    id: 'conflict-abcdefabcdefabcdefab',
    title: 'Toplantı (çakışan kopya)',
    body: 'yerel metin',
    rev: 1,
    pinned: false,
    archived: false,
  })
  rpcResults = [{ status: 'conflict', note: row({ body: 'sunucu metni', rev: 4 }), copy }]
  pullRows = [copy]

  const response = await sync([note({ rev: 3 })])

  expect(response.conflicts).toHaveLength(1)
  expect(response.conflicts?.[0]?.noteId).toBe(NOTE_ID)
  expect(response.conflicts?.[0]?.kept.body).toBe('sunucu metni')
  expect(response.conflicts?.[0]?.copy.id).toBe(copy.id)
  // The copy arrives with the pull too, but its own echo is filtered out.
  expect(response.notes.some((item) => item.id === copy.id)).toBe(false)
  expect(response.applied).toHaveLength(0)
})

test('an unchanged retry acknowledges the note without a conflict', async () => {
  rpcResults = [{ status: 'unchanged', note: row({ body: 'aynı metin', rev: 5 }) }]
  pullRows = []

  const response = await sync([note({ body: 'aynı metin', rev: 5 })])

  expect(response.applied).toHaveLength(1)
  expect(response.applied[0]?.rev).toBe(5)
  expect(response.conflicts).toEqual([])
})

test('a tombstone for a note the server never had stays a local delete', async () => {
  rpcResults = [{ status: 'missing' }]
  pullRows = []

  const response = await sync([note({ deleted: true, rev: 1 })])

  expect(response.applied).toHaveLength(1)
  expect(response.applied[0]?.deleted).toBe(true)
  expect(response.applied[0]?.rev).toBe(1)
})

test('a project that has not run schema.sql gets a clear migration message', async () => {
  rpcError = {
    message:
      'Could not find the function public.sync_note(p_note, p_preserve_ink, p_purge) in the schema cache',
  }
  try {
    await expect(sync([note()])).rejects.toThrow(/supabase\/schema\.sql/)
  } finally {
    rpcError = null
  }
})
