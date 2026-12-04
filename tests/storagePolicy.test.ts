import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

/**
 * The storage RLS policies from supabase/schema.sql, run by PostgreSQL.
 *
 * The bucket is private and objects are named after their attachment id.
 * Everything meaningful happens in the policy: an object may only appear when
 * the caller already owns an attachment row with that id, so an upload cannot
 * be made for someone else or without metadata.
 */

const ALICE = '11111111-1111-1111-1111-111111111111'
const BOB = '22222222-2222-2222-2222-222222222222'

const schema = readFileSync(
  join(import.meta.dir, '..', 'supabase', 'schema.sql'),
  'utf8',
)
const attachmentsTable = schema.match(
  /create table if not exists public\.attachments \([\s\S]*?\n\);/i,
)?.[0]
const policyStart = schema.indexOf('create policy murekkep_files_read')
const policyEnd = schema.indexOf('-- 7)', policyStart)
const storagePolicies = schema.slice(policyStart, policyEnd)

let db: PGlite

beforeAll(async () => {
  if (!attachmentsTable || !storagePolicies) {
    throw new Error(
      'supabase/schema.sql: attachments tablosu veya storage politikaları bulunamadı.',
    )
  }
  db = new PGlite()
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
      )::uuid
    $$;
    create schema storage;
    create table storage.objects (bucket_id text not null, name text not null);
    alter table storage.objects enable row level security;
  `)
  await db.exec(attachmentsTable)
  await db.exec(`
    alter table public.attachments enable row level security;
    create policy owner_all on public.attachments for all to authenticated
      using (owner_sub = auth.uid())
      with check (owner_sub = auth.uid());
    grant usage on schema public, auth, storage to authenticated;
    grant select, insert, update, delete on public.attachments to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated;
    grant execute on function auth.uid() to authenticated;
    insert into auth.users (id) values ('${ALICE}'), ('${BOB}');
  `)
  await db.exec(storagePolicies)
})

afterAll(async () => {
  await db.close()
})

async function claim(uid: string | null): Promise<void> {
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    uid ? JSON.stringify({ sub: uid }) : '',
  ])
}

async function runAs<T>(uid: string | null, run: () => Promise<T>): Promise<T> {
  await claim(uid)
  await db.exec('set role authenticated')
  try {
    return await run()
  } finally {
    await db.exec('reset role')
  }
}

async function addAttachment(id: string, owner: string): Promise<void> {
  await runAs(owner, async () => {
    await db.query(
      `insert into public.attachments (id, owner_sub, note_id, name, mime, size, created_at)
       values ($1, $2, 'note-1', 'ek.png', 'image/png', 4, 1700000000000)`,
      [id, owner],
    )
  })
}

const addObject = (name: string): Promise<unknown> =>
  runAs(ALICE, async () => {
    await db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [
      'murekkep-files',
      name,
    ])
  })

test('the owner uploads after creating the attachment row', async () => {
  await addAttachment('attach-alice-01', ALICE)

  await expect(addObject('attach-alice-01')).resolves.toBeUndefined()
})

test('an object without the caller attachment row is refused', async () => {
  await expect(addObject('attach-nobody-01')).rejects.toThrow(
    /row-level security/,
  )
})

test("an object named after another user's attachment is refused", async () => {
  await addAttachment('attach-alice-02', ALICE)

  await claim(BOB)
  await db.exec('set role authenticated')
  try {
    await expect(
      db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [
        'murekkep-files',
        'attach-alice-02',
      ]),
    ).rejects.toThrow(/row-level security/)
  } finally {
    await db.exec('reset role')
  }
})

test('a metadata row cannot be created for somebody else', async () => {
  await claim(BOB)
  await db.exec('set role authenticated')
  try {
    await expect(
      db.query(
        `insert into public.attachments (id, owner_sub, note_id, name, mime, size, created_at)
         values ('attach-forged-01', $1, 'note-1', 'x.png', 'image/png', 1, 1)`,
        [ALICE],
      ),
    ).rejects.toThrow(/row-level security/)
  } finally {
    await db.exec('reset role')
  }
})

test('another user cannot update or delete the object', async () => {
  await addAttachment('attach-alice-03', ALICE)
  await addObject('attach-alice-03')

  await runAs(BOB, async () => {
    const updated = await db.query(
      "update storage.objects set name = 'hijacked' where name = $1 returning name",
      ['attach-alice-03'],
    )
    expect(updated.rows).toHaveLength(0)
    const deleted = await db.query(
      'delete from storage.objects where name = $1 returning name',
      ['attach-alice-03'],
    )
    expect(deleted.rows).toHaveLength(0)
  })

  const { rows } = await runAs(ALICE, async () =>
    db.query('select name from storage.objects where name = $1', [
      'attach-alice-03',
    ]),
  )
  expect(rows).toHaveLength(1)
})

test('the owner deletes the object', async () => {
  await addAttachment('attach-alice-04', ALICE)
  await addObject('attach-alice-04')

  const { rows } = await runAs(ALICE, async () =>
    db.query('delete from storage.objects where name = $1 returning name', [
      'attach-alice-04',
    ]),
  )
  expect(rows).toHaveLength(1)
})
