import { afterAll, beforeEach, expect, mock, test } from 'bun:test'
import * as supabaseModule from '../src/client/supabase'

/**
 * The attachment write path against a fake Supabase client. The order it calls
 * storage and metadata in is the security property: the storage policy only
 * accepts an object whose attachment row already exists.
 */

const USER = '11111111-1111-1111-1111-111111111111'
const NOTE = 'note-attach-01'

type Failures = {
  list: string | null
  insert: string | null
  deleteRow: string | null
  upload: string | null
  remove: string | null
  rpc: string | null
}

let failures: Failures
/** Every client call, in order, so ordering is asserted instead of assumed. */
let events: string[]
let inserted: Record<string, unknown>[]
let removed: string[][]
let rows: {
  id: string
  note_id?: string
  name?: string
  mime?: string
  size?: number
  created_at?: number
}[]
let notes: { id: string; title: string; deleted: boolean }[]

const resetFailures = (): Failures => ({
  list: null,
  insert: null,
  deleteRow: null,
  upload: null,
  remove: null,
  rpc: null,
})

const fakeClient = {
  auth: {
    getUser: async () => ({ data: { user: { id: USER } } }),
    signOut: async () => {
      events.push('signout')
    },
  },
  from: (table: string) => ({
    insert: async (row: Record<string, unknown>) => {
      events.push(`insert:${table}`)
      inserted.push(row)
      return { error: failures.insert ? { message: failures.insert } : null }
    },
    delete: () => ({
      eq: async (column: string, value: string) => {
        events.push(`delete:${column}=${value}`)
        return { error: failures.deleteRow ? { message: failures.deleteRow } : null }
      },
      in: async (_column: string, _values: string[]) => {
        events.push('delete:in')
        return { error: failures.deleteRow ? { message: failures.deleteRow } : null }
      },
    }),
    select: () => ({
      in: async (_column: string, values: string[]) => ({
        data: notes.filter((note) => values.includes(note.id)),
        error: failures.list ? { message: failures.list } : null,
      }),
      order: () => ({
        range: async (from: number, to: number) => ({
          data: rows.slice(from, to + 1),
          error: failures.list ? { message: failures.list } : null,
        }),
      }),
    }),
  }),
  storage: {
    from: () => ({
      upload: async (id: string) => {
        events.push(`upload:${id}`)
        return { error: failures.upload ? { message: failures.upload } : null }
      },
      remove: async (ids: string[]) => {
        events.push('remove')
        removed.push(ids)
        return { error: failures.remove ? { message: failures.remove } : null }
      },
    }),
  },
  rpc: async () => {
    events.push('rpc')
    return { error: failures.rpc ? { message: failures.rpc } : null }
  },
}

mock.module('../src/client/supabase', () => ({
  ...supabaseModule,
  getSupabase: async () => fakeClient,
}))

// api.ts builds URLs from the page origin.
;(globalThis as unknown as { window: unknown }).window = {
  location: { origin: 'https://murekkep.test' },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}

const { api } = await import('../src/client/api')

afterAll(() => {
  mock.restore()
  delete (globalThis as unknown as { window?: unknown }).window
})

beforeEach(() => {
  failures = resetFailures()
  events = []
  inserted = []
  removed = []
  rows = []
  notes = []
})

const file = (): File =>
  new File([new Uint8Array([1, 2, 3, 4])], 'fatura.png', { type: 'image/png' })

const upload = (): Promise<{ attachment: { id: string; noteId: string; name: string } }> =>
  api<{ attachment: { id: string; noteId: string; name: string } }>(
    `/api/attachments/${NOTE}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-File-Name': encodeURIComponent('fatura.png'),
      },
      body: file(),
    },
  )

const cleanup = (): Promise<{ ok: true }> =>
  api<{ ok: true }>('/api/auth/account/delete', { method: 'POST' })

test('the metadata row is written before the bytes are uploaded', async () => {
  const response = await upload()

  expect(events).toHaveLength(2)
  expect(events[0]).toBe('insert:attachments')
  expect(events[1]).toBeString()
  expect(events[1]!.startsWith('upload:')).toBe(true)
  expect(inserted[0]).toMatchObject({
    owner_sub: USER,
    note_id: NOTE,
    name: 'fatura.png',
    mime: 'image/png',
    size: 4,
  })
  expect(response.attachment.id).toBe(inserted[0]?.id as string)
  expect(response.attachment.noteId).toBe(NOTE)
})

test('an upload refused by the storage policy rolls its row back', async () => {
  // The storage policy ties the object to the caller's attachment row; a
  // refused insert is what a write on somebody else's behalf looks like.
  failures.upload = 'new row violates row-level security policy'

  await expect(upload()).rejects.toThrow(/row-level security/)

  expect(events[0]).toBe('insert:attachments')
  // The object is removed while its row still authorizes the delete.
  expect(events[2]).toBe('remove')
  expect(events[3]?.startsWith('delete:id=')).toBe(true)
  expect(inserted[0]?.owner_sub).toBe(USER)
})

test('a rollback that also fails is reported instead of hidden', async () => {
  failures.upload = 'storage unavailable'
  failures.remove = 'cleanup denied'

  await expect(upload()).rejects.toThrow(/temizlenemedi/)
  // The row stays: it is the only thing that can authorize deleting the
  // half-written object later.
  expect(events.some((event) => event.startsWith('delete:id='))).toBe(false)
  expect(events[2]).toBe('remove')
})

test('a failed metadata insert never reaches storage', async () => {
  failures.insert = 'new row violates row-level security policy'

  await expect(upload()).rejects.toThrow(/row-level security/)
  expect(events).toEqual(['insert:attachments'])
  expect(removed).toHaveLength(0)
})

test('deleting an attachment removes the object first, then its row', async () => {
  const remove = await api<{ ok: true }>('/api/attachments/attach-01', {
    method: 'DELETE',
  })

  expect(remove.ok).toBe(true)
  expect(events).toEqual(['remove', 'delete:id=attach-01'])
  expect(removed[0]).toEqual(['attach-01'])
})

test('a storage delete failure keeps the metadata row for a retry', async () => {
  failures.remove = 'storage unavailable'

  await expect(
    api('/api/attachments/attach-01', { method: 'DELETE' }),
  ).rejects.toThrow(/Dosya silinemedi/)

  expect(events).toEqual(['remove'])
})

test('account deletion stops before the RPC when storage fails', async () => {
  rows = [{ id: 'attach-01' }, { id: 'attach-02' }]
  failures.remove = 'storage unavailable'

  await expect(cleanup()).rejects.toThrow(/hesap silinmedi/)
  expect(events).toEqual(['remove'])
  expect(events).not.toContain('rpc')
  expect(events).not.toContain('signout')
})

test('account deletion is retryable and then removes the metadata via RPC', async () => {
  rows = [{ id: 'attach-01' }]
  failures.remove = 'storage unavailable'
  await expect(cleanup()).rejects.toThrow(/hesap silinmedi/)

  failures.remove = null
  const done = await cleanup()

  expect(done.ok).toBe(true)
  expect(events.filter((event) => event === 'remove')).toHaveLength(2)
  expect(events).toContain('rpc')
  expect(events.at(-1)).toBe('signout')
})

test('account deletion checks the attachment list before touching storage', async () => {
  failures.list = 'list denied'

  await expect(cleanup()).rejects.toThrow(/list denied/)
  expect(events).toEqual([])
})

test('account deletion pages past the first thousand attachments', async () => {
  rows = Array.from({ length: 1_001 }, (_, index) => ({
    id: `attach-${String(index).padStart(4, '0')}`,
  }))

  const done = await cleanup()

  expect(done.ok).toBe(true)
  expect(removed.flat()).toHaveLength(1_001)
  expect(events).toContain('rpc')
})

test('orphan cleanup keeps a fresh attachment whose note has not synced', async () => {
  rows = [
    {
      id: 'attach-fresh',
      note_id: 'note-local',
      name: 'yeni.png',
      mime: 'image/png',
      size: 6,
      created_at: Date.now(),
    },
  ]

  const result = await api<{ removed: number }>('/api/attachments/orphans', {
    method: 'DELETE',
  })

  expect(result.removed).toBe(0)
  expect(events).toEqual([])
})

test('orphan cleanup removes deleted-note files but keeps live ones', async () => {
  const old = Date.now() - 11 * 60_000
  rows = [
    {
      id: 'attach-deleted',
      note_id: 'note-deleted',
      name: 'eski.png',
      mime: 'image/png',
      size: 4,
      created_at: old,
    },
    {
      id: 'attach-live',
      note_id: 'note-live',
      name: 'canli.png',
      mime: 'image/png',
      size: 5,
      created_at: old,
    },
  ]
  notes = [
    { id: 'note-deleted', title: 'silinmiş', deleted: true },
    { id: 'note-live', title: 'canlı', deleted: false },
  ]

  const result = await api<{ removed: number; bytes: number }>(
    '/api/attachments/orphans',
    { method: 'DELETE' },
  )

  expect(result.removed).toBe(1)
  expect(result.bytes).toBe(4)
  expect(removed[0]).toEqual(['attach-deleted'])
  expect(events).toContain('delete:in')
})

test('the storage report sees past a thousand rows and resolves live notes', async () => {
  const old = Date.now() - 11 * 60_000
  rows = Array.from({ length: 1_001 }, (_, index) => ({
    id: `attach-${String(index).padStart(4, '0')}`,
    note_id: index === 999 ? 'note-live' : `note-gone-${index}`,
    name: 'x.png',
    mime: 'image/png',
    size: index === 999 ? 999 : 1,
    created_at: old,
  }))
  notes = [{ id: 'note-live', title: 'Canlı', deleted: false }]

  const info = await api<{
    count: number
    orphans: { count: number }
    largest: { noteTitle: string }[]
  }>('/api/storage')

  expect(info.count).toBe(1_001)
  expect(info.orphans.count).toBe(1_000)
  expect(info.largest[0]?.noteTitle).toBe('Canlı')
})

test('the storage report does not call a fresh unsynced file an orphan', async () => {
  rows = [
    {
      id: 'attach-fresh',
      note_id: 'note-local',
      name: 'yeni.png',
      mime: 'image/png',
      size: 6,
      created_at: Date.now(),
    },
  ]
  notes = []

  const info = await api<{ orphans: { count: number; bytes: number } }>(
    '/api/storage',
  )

  expect(info.orphans).toEqual({ count: 0, bytes: 0 })
})
