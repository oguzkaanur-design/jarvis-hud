import { beforeEach, afterEach, describe, expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import { FakeD1 } from './support/fakeD1'
import {
  ORIGIN,
  OTHER_TOKEN,
  TOKEN,
  envFor,
  installFetch,
  json,
  request,
} from './support/routeHarness'

let app: ReturnType<typeof createApp>
let db: FakeD1
let env: ReturnType<typeof envFor>
let restore: () => void

beforeEach(() => {
  app = createApp()
  db = new FakeD1()
  env = envFor(db)
  restore = installFetch(() => json({ error: 'unexpected request' }, 404))
})

afterEach(() => restore())

describe('POST/GET /api/vault', () => {
  test('a request without a session is refused before D1 is touched', async () => {
    const response = await app.request(`${ORIGIN}/api/vault`, {}, env)

    expect(response.status).toBe(401)
    expect(db.created).toEqual([])
  })

  test('D1 tables are created lazily and the vault starts empty', async () => {
    const response = await app.request(
      `${ORIGIN}/api/vault`,
      request('/api/vault'),
      env,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ salt: null, check: null, notes: [] })
    expect(db.created).toContain('vault_meta')
    expect(db.created).toContain('vault_notes')
  })

  test('setup, encrypted note save, account isolation and deletion', async () => {
    const setup = await app.request(
      `${ORIGIN}/api/vault/setup`,
      request('/api/vault/setup', {
        method: 'PUT',
        body: { salt: 'c2FsdC1ieXRlcy0xNiEhIQ==', check: 'aXYtY2hlY2stYnl0ZXM=' },
      }),
      env,
    )
    expect(setup.status).toBe(200)

    const saved = await app.request(
      `${ORIGIN}/api/vault/notes/vault-note-1`,
      request('/api/vault/notes/vault-note-1', {
        method: 'PUT',
        body: { blob: 'aXYtYnl0ZXMuY2lwaGVyLWJ5dGVz', updatedAt: 1_700_000_000_000 },
      }),
      env,
    )
    expect(saved.status).toBe(200)

    const ownerRead = await app.request(
      `${ORIGIN}/api/vault`,
      request('/api/vault'),
      env,
    )
    expect(await ownerRead.json()).toMatchObject({
      salt: 'c2FsdC1ieXRlcy0xNiEhIQ==',
      check: 'aXYtY2hlY2stYnl0ZXM=',
      notes: [{ id: 'vault-note-1', blob: 'aXYtYnl0ZXMuY2lwaGVyLWJ5dGVz' }],
    })

    // Another signed-in account cannot see the first account's vault.
    const otherRead = await app.request(
      `${ORIGIN}/api/vault`,
      request('/api/vault', { token: OTHER_TOKEN }),
      env,
    )
    expect(await otherRead.json()).toEqual({ salt: null, check: null, notes: [] })

    const removed = await app.request(
      `${ORIGIN}/api/vault/notes/vault-note-1`,
      request('/api/vault/notes/vault-note-1', { method: 'DELETE' }),
      env,
    )
    expect(removed.status).toBe(200)

    const afterDelete = await app.request(
      `${ORIGIN}/api/vault`,
      request('/api/vault'),
      env,
    )
    expect((await afterDelete.json()) as { notes: unknown[] }).toMatchObject({
      notes: [],
    })
  })

  test('every mutation refuses a sessionless request before D1 setup', async () => {
    const mutations = [
      { path: '/api/vault/setup', method: 'PUT', body: { salt: 'x', check: 'y' } },
      {
        path: '/api/vault/notes/vault-note-1',
        method: 'PUT',
        body: { blob: 'ciphertext', updatedAt: 1 },
      },
      { path: '/api/vault/notes/vault-note-1', method: 'DELETE' },
    ] as const

    for (const mutation of mutations) {
      const response = await app.request(
        `${ORIGIN}${mutation.path}`,
        request(mutation.path, {
          method: mutation.method,
          token: '',
          body: 'body' in mutation ? mutation.body : undefined,
        }),
        env,
      )
      expect(response.status).toBe(401)
    }
    expect(db.created).toEqual([])
  })

  test('mutations are same-origin only', async () => {
    const response = await app.request(
      `${ORIGIN}/api/vault/setup`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ salt: 'x'.repeat(24), check: 'y'.repeat(24) }),
      },
      env,
    )

    expect(response.status).toBe(403)
    expect(db.created).toEqual([])
  })

  test('invalid vault payloads stay out of D1', async () => {
    const response = await app.request(
      `${ORIGIN}/api/vault/notes/vault-note-1`,
      request('/api/vault/notes/vault-note-1', {
        method: 'PUT',
        body: { blob: '', updatedAt: 0 },
      }),
      env,
    )
    expect(response.status).toBe(400)
    expect(db.rows('vault_notes')).toEqual([])
  })
})
