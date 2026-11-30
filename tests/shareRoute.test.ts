import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import { FakeD1 } from './support/fakeD1'
import {
  ORIGIN,
  OTHER_TOKEN,
  SUPABASE,
  TOKEN,
  USER,
  envFor,
  installFetch,
  json,
  request,
} from './support/routeHarness'

const NOTE_ID = 'note-share-1'

let app: ReturnType<typeof createApp>
let db: FakeD1
let env: ReturnType<typeof envFor>
let restore: () => void

beforeEach(() => {
  app = createApp()
  db = new FakeD1()
  env = envFor(db)
  restore = installFetch((url) => {
    if (!url.startsWith(`${SUPABASE}/rest/v1/notes?`))
      return json({ error: 'unexpected request' }, 404)
    const parsed = new URL(url)
    const select = parsed.searchParams.get('select') ?? ''
    if (select === 'id') {
      const owner = parsed.searchParams.get('owner_sub')
      const id = parsed.searchParams.get('id')
      return json(
        owner === `eq.${USER}` && id === `eq.${NOTE_ID}`
          ? [{ id: NOTE_ID }]
          : [],
      )
    }
    return json([
      {
        title: 'Bütçe kararı',
        body: '<p>Karar: <strong>42 bin TL</strong></p><script>alert(1)</script>',
        updated_at: 1_700_000_000_000,
      },
    ])
  })
})

afterEach(() => restore())

describe('share links', () => {
  test('unauthenticated creation is refused without writing D1', async () => {
    const response = await app.request(
      `${ORIGIN}/api/share`,
      request('/api/share', { method: 'POST', body: { noteId: NOTE_ID }, token: '' }),
      env,
    )

    expect(response.status).toBe(401)
    expect(db.created).toEqual([])
  })

  test('another account cannot share a note it does not own', async () => {
    const response = await app.request(
      `${ORIGIN}/api/share`,
      request('/api/share', {
        method: 'POST',
        token: OTHER_TOKEN,
        body: { noteId: NOTE_ID },
      }),
      env,
    )

    expect(response.status).toBe(404)
  })

  test('a link renders escaped read-only text and stops working after revoke', async () => {
    const created = await app.request(
      `${ORIGIN}/api/share`,
      request('/api/share', { method: 'POST', body: { noteId: NOTE_ID } }),
      env,
    )
    expect(created.status).toBe(200)
    expect(db.created).toContain('share_links')
    expect(db.altered).toContain('share_links.expires_at')
    const { token, url, expiresAt } = (await created.json()) as {
      token: string
      url: string
      expiresAt: number
    }
    expect(token).toMatch(/^[a-f0-9]{32}$/)
    expect(url).toBe(`${ORIGIN}/s/${token}`)
    expect(expiresAt).toBeGreaterThan(Date.now() + 6 * 86_400_000)

    const published = await app.request(`${ORIGIN}/s/${token}`, {}, env)
    expect(published.status).toBe(200)
    expect(published.headers.get('content-type')).toStartWith('text/html')
    expect(published.headers.get('x-robots-tag')).toContain('noindex')
    const html = await published.text()
    expect(html).toContain('Bütçe kararı')
    expect(html).toContain('Karar: 42 bin TL')
    expect(html).not.toContain('<script>alert(1)</script>')

    // Another account's delete is a no-op because rows are owner-scoped.
    const foreignRevoke = await app.request(
      `${ORIGIN}/api/share/note/${NOTE_ID}`,
      request(`/api/share/note/${NOTE_ID}`, {
        method: 'DELETE',
        token: OTHER_TOKEN,
      }),
      env,
    )
    expect(foreignRevoke.status).toBe(200)
    expect((await app.request(`${ORIGIN}/s/${token}`, {}, env)).status).toBe(200)

    const revoked = await app.request(
      `${ORIGIN}/api/share/note/${NOTE_ID}`,
      request(`/api/share/note/${NOTE_ID}`, {
        method: 'DELETE',
        token: TOKEN,
      }),
      env,
    )
    expect(revoked.status).toBe(200)
    expect(db.rows('share_links')).toEqual([])

    const gone = await app.request(`${ORIGIN}/s/${token}`, {}, env)
    expect(gone.status).toBe(404)
  })

  test('creates links with an explicit lifetime and lists them per note', async () => {
    const before = Date.now()
    const first = await app.request(
      `${ORIGIN}/api/share`,
      request('/api/share', {
        method: 'POST',
        body: { noteId: NOTE_ID, expiresInDays: 30 },
      }),
      env,
    )
    const second = await app.request(
      `${ORIGIN}/api/share`,
      request('/api/share', {
        method: 'POST',
        body: { noteId: NOTE_ID, expiresInDays: 1 },
      }),
      env,
    )
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const firstBody = (await first.json()) as { token: string; expiresAt: number }
    const secondBody = (await second.json()) as { token: string; expiresAt: number }
    expect(firstBody.expiresAt).toBeGreaterThanOrEqual(before + 30 * 86_400_000)
    expect(secondBody.expiresAt).toBeLessThan(firstBody.expiresAt)

    const listed = await app.request(
      `${ORIGIN}/api/share?noteId=${NOTE_ID}`,
      request(`/api/share?noteId=${NOTE_ID}`),
      env,
    )
    expect(listed.status).toBe(200)
    const { links } = (await listed.json()) as {
      links: { token: string; expiresAt: number | null }[]
    }
    expect(links).toHaveLength(2)
    expect(links.map((link) => link.token).sort()).toEqual(
      [secondBody.token, firstBody.token].sort(),
    )
    expect(links.every((link) => typeof link.expiresAt === 'number')).toBe(true)

    const foreign = await app.request(
      `${ORIGIN}/api/share?noteId=${NOTE_ID}`,
      request(`/api/share?noteId=${NOTE_ID}`, { token: OTHER_TOKEN }),
      env,
    )
    expect(foreign.status).toBe(200)
    expect(((await foreign.json()) as { links: unknown[] }).links).toEqual([])

    const anonymous = await app.request(
      `${ORIGIN}/api/share?noteId=${NOTE_ID}`,
      request(`/api/share?noteId=${NOTE_ID}`, { token: '' }),
      env,
    )
    expect(anonymous.status).toBe(401)
  })

  test('revokes one link without touching the note\'s other links', async () => {
    const make = async () => {
      const response = await app.request(
        `${ORIGIN}/api/share`,
        request('/api/share', { method: 'POST', body: { noteId: NOTE_ID } }),
        env,
      )
      return (await response.json()) as { token: string }
    }
    const keep = await make()
    const drop = await make()

    const foreign = await app.request(
      `${ORIGIN}/api/share/${drop.token}`,
      request(`/api/share/${drop.token}`, {
        method: 'DELETE',
        token: OTHER_TOKEN,
      }),
      env,
    )
    expect(foreign.status).toBe(200)
    expect(db.rows('share_links')).toHaveLength(2)

    const revoked = await app.request(
      `${ORIGIN}/api/share/${drop.token}`,
      request(`/api/share/${drop.token}`, { method: 'DELETE' }),
      env,
    )
    expect(revoked.status).toBe(200)
    expect(db.rows('share_links').map((row) => row.token)).toEqual([keep.token])

    expect((await app.request(`${ORIGIN}/s/${drop.token}`, {}, env)).status).toBe(
      404,
    )
    expect((await app.request(`${ORIGIN}/s/${keep.token}`, {}, env)).status).toBe(
      200,
    )
  })

  test('an expired link returns 404 while a live link still renders', async () => {
    const make = async () => {
      const response = await app.request(
        `${ORIGIN}/api/share`,
        request('/api/share', {
          method: 'POST',
          body: { noteId: NOTE_ID, expiresInDays: 1 },
        }),
        env,
      )
      return (await response.json()) as { token: string }
    }
    const expired = await make()
    const live = await make()
    const expiredRow = db
      .rows('share_links')
      .find((row) => row.token === expired.token)
    expect(expiredRow).toBeTruthy()
    expiredRow!.expires_at = Date.now() - 1

    expect(
      (await app.request(`${ORIGIN}/s/${expired.token}`, {}, env)).status,
    ).toBe(404)
    expect((await app.request(`${ORIGIN}/s/${live.token}`, {}, env)).status).toBe(
      200,
    )
  })

  test('rejects an invalid lifetime without writing a link', async () => {
    for (const expiresInDays of [0, 366, 1.5, '7']) {
      const response = await app.request(
        `${ORIGIN}/api/share`,
        request('/api/share', {
          method: 'POST',
          body: { noteId: NOTE_ID, expiresInDays },
        }),
        env,
      )
      expect(response.status).toBe(400)
    }
    expect(db.rows('share_links')).toEqual([])
  })

  test('revoking a token without a session leaves the link live', async () => {
    const created = await app.request(
      `${ORIGIN}/api/share`,
      request('/api/share', { method: 'POST', body: { noteId: NOTE_ID } }),
      env,
    )
    const { token } = (await created.json()) as { token: string }

    const anonymous = await app.request(
      `${ORIGIN}/api/share/${token}`,
      request(`/api/share/${token}`, { method: 'DELETE', token: '' }),
      env,
    )

    expect(anonymous.status).toBe(401)
    expect(db.rows('share_links')).toHaveLength(1)
    expect((await app.request(`${ORIGIN}/s/${token}`, {}, env)).status).toBe(200)
  })

  test('share mutations reject a foreign origin', async () => {
    const response = await app.request(
      `${ORIGIN}/api/share`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ noteId: NOTE_ID }),
      },
      env,
    )

    expect(response.status).toBe(403)
    expect(db.created).toEqual([])
  })
})
