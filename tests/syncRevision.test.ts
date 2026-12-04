import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

/**
 * The sync conflict policy as the database enforces it.
 *
 * These tests run the real `public.sync_note` function from
 * supabase/schema.sql on PGlite (PostgreSQL compiled to WASM), with the same
 * RLS policy and an auth.uid() that reads the JWT claims the way Supabase does.
 * PGlite has a single backend, so two "devices" are two serialized calls; the
 * advisory lock and row lock are what serialize them in production.
 */

const ALICE = '11111111-1111-1111-1111-111111111111'
const BOB = '22222222-2222-2222-2222-222222222222'

type SyncNote = {
  status: 'applied' | 'unchanged' | 'stale' | 'conflict' | 'missing'
  note?: Record<string, unknown>
  previous?: Record<string, unknown> | null
  copy?: Record<string, unknown> | null
  duplicate?: boolean
}

let db: PGlite

const schema = readFileSync(
  join(import.meta.dir, '..', 'supabase', 'schema.sql'),
  'utf8',
)
const notesTable = schema.match(
  /create table if not exists public\.notes \([\s\S]*?\n\);/i,
)?.[0]
const syncNoteFunction = schema.match(
  // The block runs to the grant, so the test applies the same permissions the
  // SQL editor installs (and not just the body).
  /create or replace function public\.sync_note[\s\S]*?to authenticated, service_role;/i,
)?.[0]
const revisionGuard = schema.match(
  // Function plus the trigger that installs it, up to the final statement.
  /create or replace function public\.notes_revision_guard[\s\S]*?execute function public\.notes_revision_guard\(\);/i,
)?.[0]

beforeAll(async () => {
  if (!notesTable || !syncNoteFunction || !revisionGuard) {
    throw new Error(
      'supabase/schema.sql: notes tablosu, public.sync_note ya da revision guard bulunamadı.',
    )
  }
  db = new PGlite()
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      -- Mirrors Supabase: a missing or empty claim is simply no user.
      select coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
      )::uuid
    $$;
  `)
  await db.exec(notesTable)
  await db.exec(`
    alter table public.notes enable row level security;
    create policy owner_all on public.notes for all to authenticated
      using (owner_sub = auth.uid())
      with check (owner_sub = auth.uid());
    grant usage on schema public, auth to authenticated;
    grant select, insert, update, delete on public.notes to authenticated;
    grant execute on function auth.uid() to authenticated;
  `)
  // Exactly the function the SQL editor installs.
  await db.exec(syncNoteFunction)
  // Re-running the section must be safe, like the rest of schema.sql.
  await db.exec(syncNoteFunction)
  await db.exec(revisionGuard)
  await db.exec(`insert into auth.users (id) values ('${ALICE}'), ('${BOB}')`)
}, 120_000)

afterAll(async () => {
  await db?.close()
})

async function claim(user: string | null): Promise<void> {
  // An unset claim is how a signed-out request looks; an empty string would
  // break the ::jsonb cast inside auth.uid().
  const claims = user ? `'${JSON.stringify({ sub: user })}'` : 'null'
  await db.exec(`select set_config('request.jwt.claims', ${claims}, false)`)
}

/** Calls the RPC as a signed-in user, the way the browser does. */
async function syncAs(
  user: string | null,
  payload: Record<string, unknown>,
  options: { preserveInk?: boolean; purge?: boolean } = {},
): Promise<SyncNote> {
  await claim(user)
  await db.exec('set role authenticated')
  try {
    const { rows } = await db.query<{ result: SyncNote }>(
      'select public.sync_note($1::jsonb, $2, $3) as result',
      [
        JSON.stringify(payload),
        options.preserveInk ?? false,
        options.purge ?? false,
      ],
    )
    return rows[0]!.result
  } finally {
    await db.exec('reset role')
  }
}

/** Reads rows under the caller's RLS, like the client's REST queries. */
async function rowsAs<T>(
  user: string,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  await claim(user)
  await db.exec('set role authenticated')
  try {
    const { rows } = await db.query<T>(sql, params)
    return rows
  } finally {
    await db.exec('reset role')
  }
}

/** A full note payload, built the way `syncPayload` in api.ts builds one. */
function note(
  id: string,
  rev: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id,
    title: 'Toplantı notu',
    body: `sürüm ${rev}`,
    tags: ['iş'],
    folder: 'İş',
    color: 'none',
    ink: [],
    template: 'blank',
    page_color: 'default',
    pinned: false,
    archived: false,
    deleted: false,
    rev,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000 + rev * 1_000,
    ...extra,
  }
  // The client stamps each request with its own clock, just after the edit.
  if (payload.synced_at === undefined)
    payload.synced_at = Number(payload.updated_at) + 500
  return payload
}

const bodyOf = (result: SyncNote): unknown => result.note?.body
const revOf = (result: SyncNote): unknown => result.note?.rev

describe('sync_note revision control', () => {
  test('a normal sync creates the note and then updates it', async () => {
    const id = 'note-normal-01'

    const created = await syncAs(ALICE, note(id, 1, { body: 'ilk hâli' }))
    expect(created.status).toBe('applied')
    expect(created.note?.owner_sub).toBe(ALICE)
    expect(revOf(created)).toBe(1)
    expect(created.previous).toBeNull()

    const updated = await syncAs(ALICE, note(id, 2, { body: 'güncel hâli' }))
    expect(updated.status).toBe('applied')
    expect(revOf(updated)).toBe(2)
    expect(updated.previous?.body).toBe('ilk hâli')

    const stored = await rowsAs<{ body: string; rev: number }>(
      ALICE,
      'select body, rev from public.notes where id = $1',
      [id],
    )
    expect(stored).toEqual([{ body: 'güncel hâli', rev: 2 }])
  })

  test('an old revision cannot overwrite the newer server note', async () => {
    const id = 'note-stale-01'
    await syncAs(ALICE, note(id, 1, { body: 'ilk' }))
    await syncAs(ALICE, note(id, 2, { body: 'yeni' }))

    // A device that still has revision 1 comes back with its own text.
    const stale = await syncAs(ALICE, note(id, 1, { body: 'eski cihaz' }))
    expect(stale.status).toBe('conflict')
    expect(bodyOf(stale)).toBe('yeni')
    expect(stale.copy?.body).toBe('eski cihaz')

    const stored = await rowsAs<{ body: string }>(
      ALICE,
      'select body from public.notes where id = $1',
      [id],
    )
    expect(stored).toEqual([{ body: 'yeni' }])
  })

  test('two devices with the same expected revision: one wins, one keeps a copy', async () => {
    const id = 'note-race-0001'
    await syncAs(ALICE, note(id, 1, { body: 'başlangıç' }))

    // Both devices read revision 1 and edit it. The lock serializes them; the
    // second writer must not overwrite the first.
    const first = await syncAs(ALICE, note(id, 2, { body: 'cihaz bir' }))
    const second = await syncAs(ALICE, note(id, 2, { body: 'cihaz iki' }))

    const outcomes = [first.status, second.status].sort()
    expect(outcomes).toEqual(['applied', 'conflict'])
    expect(first.status).toBe('applied')
    expect(second.status).toBe('conflict')

    const stored = await rowsAs<{ body: string; rev: number }>(
      ALICE,
      'select body, rev from public.notes where id = $1 and id not like $2',
      [id, 'conflict-%'],
    )
    expect(stored).toEqual([{ body: 'cihaz bir', rev: 2 }])

    const copies = await rowsAs<{ body: string; title: string }>(
      ALICE,
      'select body, title from public.notes where id like $1 and body = $2',
      ['conflict-%', 'cihaz iki'],
    )
    expect(copies).toHaveLength(1)
    expect(copies[0]?.body).toBe('cihaz iki')
    expect(copies[0]?.title).toEndWith('(çakışan kopya)')
  })

  test('a retry of the winning write is unchanged, not a conflict', async () => {
    const id = 'note-retry-01'
    await syncAs(ALICE, note(id, 1, { body: 'ilk' }))
    const applied = await syncAs(ALICE, note(id, 2, { body: 'yeni' }))
    expect(applied.status).toBe('applied')

    // The response was lost on the way back and the client repeats the request.
    const retry = await syncAs(ALICE, note(id, 2, { body: 'yeni' }))
    expect(retry.status).toBe('unchanged')
    expect(bodyOf(retry)).toBe('yeni')

    const copies = await rowsAs<{ id: string }>(
      ALICE,
      'select id from public.notes where id like $1 and body = $2',
      ['conflict-%', 'yeni'],
    )
    expect(copies).toHaveLength(0)
  })

  test('resending a rejected edit finds its copy instead of making another', async () => {
    const id = 'note-dedup-01'
    await syncAs(ALICE, note(id, 1, { body: 'ilk' }))
    await syncAs(ALICE, note(id, 2, { body: 'sunucu' }))

    const rejected = note(id, 1, { body: 'reddedilen metin' })
    const first = await syncAs(ALICE, rejected)
    expect(first.status).toBe('conflict')
    expect(first.duplicate).toBeUndefined()

    const again = await syncAs(ALICE, rejected)
    expect(again.status).toBe('conflict')
    expect(again.duplicate).toBe(true)
    expect(again.copy?.id).toBe(first.copy?.id)

    const copies = await rowsAs<{ id: string }>(
      ALICE,
      'select id from public.notes where id like $1 and body = $2',
      ['conflict-%', 'reddedilen metin'],
    )
    expect(copies).toHaveLength(1)
  })

  test('a losing delete does not erase the newer edit', async () => {
    const id = 'note-delete-01'
    await syncAs(ALICE, note(id, 1, { body: 'yaşasın' }))
    await syncAs(ALICE, note(id, 2, { body: 'yeni metin' }))

    const staleDelete = await syncAs(
      ALICE,
      note(id, 1, { body: 'yaşasın', deleted: true }),
    )
    expect(staleDelete.status).toBe('stale')
    expect(bodyOf(staleDelete)).toBe('yeni metin')
    expect(staleDelete.note?.deleted).toBe(false)
  })

  test('an offline edit is stamped with the request time so other devices can pull it', async () => {
    const id = 'note-offline-01'
    const editedAt = 1_700_000_000_000
    const cursorOfOtherDevice = editedAt + 5_000
    const syncedAt = editedAt + 10_000

    const applied = await syncAs(
      ALICE,
      note(id, 1, {
        body: 'çevrimdışı yazıldı',
        created_at: editedAt,
        updated_at: editedAt,
        synced_at: syncedAt,
      }),
    )
    expect(applied.status).toBe('applied')
    const [row] = await rowsAs<{ updated_at: bigint }>(
      ALICE,
      'select updated_at from public.notes where id = $1',
      [id],
    )
    expect(Number(row?.updated_at)).toBeGreaterThan(cursorOfOtherDevice)

    // The conflict copy uses the same clock, so it is pullable as well.
    const stale = await syncAs(
      ALICE,
      note(id, 1, {
        body: 'daha eski çevrimdışı metin',
        created_at: editedAt - 1_000,
        updated_at: editedAt - 1_000,
        synced_at: syncedAt + 20_000,
      }),
    )
    expect(stale.status).toBe('conflict')
    expect(Number(stale.copy?.updated_at)).toBeGreaterThan(cursorOfOtherDevice)
  })

  test('a purge cannot erase a note another device restored', async () => {
    const id = 'note-restore-01'
    await syncAs(ALICE, note(id, 1, { body: 'ilk' }))
    await syncAs(ALICE, note(id, 2, { body: 'ilk', deleted: true }))
    const restored = await syncAs(
      ALICE,
      note(id, 3, { body: 'geri getirildi', deleted: false }),
    )
    expect(restored.status).toBe('applied')

    const purge = await syncAs(
      ALICE,
      // The purger's snapshot is the trashed rev 2, so it sends rev 3.
      note(id, 3, { body: 'geri getirildi', deleted: true }),
      { purge: true },
    )
    expect(purge.status).toBe('stale')
    expect(purge.note?.deleted).toBe(false)
    expect(bodyOf(purge)).toBe('geri getirildi')

    const [stored] = await rowsAs<{ deleted: boolean }>(
      ALICE,
      'select deleted from public.notes where id = $1',
      [id],
    )
    expect(stored?.deleted).toBe(false)
  })

  test('delete then empty the trash before the delete syncs still purges', async () => {
    const id = 'note-fast-purge'
    await syncAs(ALICE, note(id, 1, { body: 'hızlı sil' }))

    // Local cut: delete bumps rev to 2, purge to 3; only the purge is sent.
    const purged = await syncAs(
      ALICE,
      note(id, 3, { body: 'hızlı sil', deleted: true }),
      { purge: true },
    )
    expect(purged.status).toBe('applied')
    expect(purged.note?.deleted).toBe(true)

    const [stored] = await rowsAs<{ deleted: boolean }>(
      ALICE,
      'select deleted from public.notes where id = $1',
      [id],
    )
    expect(stored?.deleted).toBe(true)
  })

  test('a text-only save keeps the drawing the server already has', async () => {
    const id = 'note-ink-0001'
    const ink = [{ c: '#2a2620', w: 2, k: 'pen', p: [1, 2, 0.5] }]
    await syncAs(ALICE, note(id, 1, { ink, body: 'çizim' }))

    const textOnly = await syncAs(ALICE, note(id, 2, { ink: [], body: 'sadece metin' }), {
      preserveInk: true,
    })
    expect(textOnly.status).toBe('applied')
    expect(textOnly.note?.ink).toEqual(ink)
    expect(textOnly.note?.body).toBe('sadece metin')
  })

  test('a tombstone for a note the server never had stays local', async () => {
    const result = await syncAs(ALICE, note('note-missing-1', 1, { deleted: true }))
    expect(result.status).toBe('missing')

    const rows = await rowsAs<{ id: string }>(
      ALICE,
      'select id from public.notes where id = $1',
      ['note-missing-1'],
    )
    expect(rows).toHaveLength(0)
  })

  test('a purge of a trashed note wins over the revision check', async () => {
    const id = 'note-purge-01'
    await syncAs(ALICE, note(id, 1, { body: 'silinecek' }))
    await syncAs(ALICE, note(id, 2, { body: 'silinecek', deleted: true }))
    const purged = await syncAs(
      ALICE,
      note(id, 1, { body: 'silinecek', deleted: true }),
      { purge: true },
    )
    expect(purged.status).toBe('applied')
    expect(purged.note?.deleted).toBe(true)
  })

  test('the owner comes from auth.uid(), never from the payload', async () => {
    const id = 'note-owner-01'
    await syncAs(ALICE, note(id, 1, { body: 'A notu' }))

    // Bob sends Alice's id, rev and even her owner_sub.
    const bWrite = await syncAs(
      BOB,
      note(id, 9, { body: 'B notu', owner_sub: ALICE }),
    )
    expect(bWrite.status).toBe('applied')
    expect(bWrite.note?.owner_sub).toBe(BOB)

    // Alice's row is untouched and Bob still cannot see it.
    const aliceRows = await rowsAs<{ body: string; rev: number }>(
      ALICE,
      'select body, rev from public.notes where id = $1',
      [id],
    )
    expect(aliceRows).toEqual([{ body: 'A notu', rev: 1 }])

    const bobSees = await rowsAs<{ owner_sub: string }>(
      BOB,
      'select owner_sub from public.notes where id = $1',
      [id],
    )
    expect(bobSees).toEqual([{ owner_sub: BOB }])
  })

  test('a direct stale write cannot rewind a note', async () => {
    const id = 'note-guard-01'
    await syncAs(ALICE, note(id, 1, { body: 'ilk' }))
    await syncAs(ALICE, note(id, 2, { body: 'güncel' }))

    await claim(ALICE)
    await db.exec('set role authenticated')
    try {
      // A restore or a cached old bundle that read rev 2 before another write.
      await expect(
        db.query('update public.notes set body = $2, rev = 2 where id = $1', [
          id,
          'eski kopya',
        ]),
      ).rejects.toThrow(/başka bir cihazda değişti/i)
      await expect(
        db.query('update public.notes set body = $2, rev = 1 where id = $1', [
          id,
          'daha eski',
        ]),
      ).rejects.toThrow(/başka bir cihazda değişti/i)
      // The same content at the same revision is a harmless retry.
      const { rows } = await db.query(
        'update public.notes set body = $2, rev = 2 where id = $1 returning id',
        [id, 'güncel'],
      )
      expect(rows).toHaveLength(1)
    } finally {
      await db.exec('reset role')
    }

    const [stored] = await rowsAs<{ body: string; rev: number }>(
      ALICE,
      'select body, rev from public.notes where id = $1',
      [id],
    )
    expect(stored).toEqual({ body: 'güncel', rev: 2 })
  })

  test('RLS still blocks a direct write to another account', async () => {
    const id = 'note-rls-0001'
    await syncAs(ALICE, note(id, 1, { body: 'dokunma' }))

    await claim(BOB)
    await db.exec('set role authenticated')
    try {
      const { rows } = await db.query(
        'update public.notes set body = $2 where id = $1 returning id',
        [id, 'ele geçirildi'],
      )
      expect(rows).toHaveLength(0)
    } finally {
      await db.exec('reset role')
    }

    const stored = await rowsAs<{ body: string }>(
      ALICE,
      'select body from public.notes where id = $1',
      [id],
    )
    expect(stored).toEqual([{ body: 'dokunma' }])
  })

  test('a request without a session is rejected', async () => {
    await claim(null)
    await db.exec('set role authenticated')
    try {
      await expect(
        db.query('select public.sync_note($1::jsonb)', [
          JSON.stringify(note('note-anon-0001', 1)),
        ]),
      ).rejects.toThrow(/not signed in/)
    } finally {
      await db.exec('reset role')
    }
  })

  test('anon has no permission to call the function', async () => {
    await claim(null)
    await db.exec('set role anon')
    try {
      await expect(
        db.query('select public.sync_note($1::jsonb)', [
          JSON.stringify(note('note-anon-0002', 1)),
        ]),
      ).rejects.toThrow(/permission denied/i)
    } finally {
      await db.exec('reset role')
    }
  })
})

/**
 * The trigger is the last line of defence for writers that bypass sync_note:
 * a backup restore, or a tab still running an older bundle that upserts the
 * notes table directly. sync_note itself always moves the revision forward.
 */
describe('notes_revision_guard', () => {
  test('a direct write cannot replace the stored revision', async () => {
    const id = 'note-guard-02'
    await syncAs(ALICE, note(id, 1, { body: 'sunucu' }))

    // A stale tab writes the same revision with its own text.
    let refused: { code?: string; message: string } | null = null
    await claim(ALICE)
    await db.exec('set role authenticated')
    try {
      await db.query(
        'update public.notes set body = $1 where id = $2 and owner_sub = $3',
        ['eski sekme', id, ALICE],
      )
    } catch (error) {
      refused = error as { code?: string; message: string }
    } finally {
      await db.exec('reset role')
    }
    // The toast renders `message`; `code` is what the client branches on.
    expect(refused?.code).toBe('40001')
    expect(refused?.message).toMatch(/başka bir cihazda değişti/i)
    // The English wording only lives in the error detail for logs.
    expect(refused?.message).not.toMatch(/cannot replace revision/i)

    // Moving the revision forward is how a legitimate writer changes the row.
    await db.exec('set role authenticated')
    try {
      await db.query(
        'update public.notes set body = $1, rev = rev + 1 where id = $2 and owner_sub = $3',
        ['yeni hâl', id, ALICE],
      )
    } finally {
      await db.exec('reset role')
    }
    const stored = await rowsAs<{ body: string; rev: number }>(
      ALICE,
      'select body, rev from public.notes where id = $1',
      [id],
    )
    expect(stored).toEqual([{ body: 'yeni hâl', rev: 2 }])
  })
})
