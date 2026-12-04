import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import { FakeD1 } from './support/fakeD1'
import {
  ORIGIN,
  OTHER_USER,
  SUPABASE,
  USER,
  envFor,
  installFetch,
  json,
  request,
} from './support/routeHarness'

const OWN_ID = 'attach-owner-01'
const OTHER_ID = 'attach-other-01'

let app: ReturnType<typeof createApp>
let env: ReturnType<typeof envFor>
let restore: () => void
let calls: string[]
let metadataStatus = 200

beforeEach(() => {
  app = createApp()
  env = envFor(new FakeD1())
  calls = []
  metadataStatus = 200
  restore = installFetch((url) => {
    calls.push(url)
    if (url.startsWith(`${SUPABASE}/rest/v1/attachments?`)) {
      if (metadataStatus !== 200) return json({ message: 'down' }, metadataStatus)
      const query = new URL(url)
      const id = query.searchParams.get('id')?.replace(/^eq\./, '')
      const owner = query.searchParams.get('owner_sub')?.replace(/^eq\./, '')
      const stored = [
        { id: OWN_ID, owner: USER, name: 'ek.png', mime: 'image/png' },
        { id: OTHER_ID, owner: OTHER_USER, name: 'baska.png', mime: 'image/png' },
      ]
      // With no owner filter the row would be returned: only the route's
      // owner_sub keeps another account's attachment invisible.
      const found = stored.find(
        (row) => row.id === id && (!owner || row.owner === owner),
      )
      return json(found ? [{ id: found.id, name: found.name, mime: found.mime }] : [])
    }
    if (url.includes('/storage/v1/object/sign/murekkep-files/')) {
      const id = url.split('/storage/v1/object/sign/murekkep-files/')[1]!.split('?')[0]
      return json({
        signedURL: `/object/sign/murekkep-files/${id}?token=test`,
      })
    }
    return json({ error: 'unexpected request' }, 404)
  })
})

afterEach(() => restore())

test('a request without a session or cookie is refused before Supabase', async () => {
  const response = await app.request(
    `${ORIGIN}/api/files/${OWN_ID}`,
    request(`/api/files/${OWN_ID}`, { token: '' }),
    env,
  )

  expect(response.status).toBe(401)
  expect(calls).toEqual([])
})

test('the owner gets a signed redirect through the session cookie', async () => {
  const response = await app.request(
    `${ORIGIN}/api/files/${OWN_ID}`,
    request(`/api/files/${OWN_ID}`, {
      // An <img src> cannot send an Authorization header; old note bodies rely
      // on this cookie form.
      token: '',
      cookie: '__Host-murekkep_session=token-primary',
    }),
    env,
  )

  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toContain(`/object/sign/murekkep-files/${OWN_ID}`)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const query = calls.find((url) => url.includes('/rest/v1/attachments?'))
  expect(query).toContain(`owner_sub=eq.${USER}`)
})

test('the owner still works through the bearer header', async () => {
  const response = await app.request(
    `${ORIGIN}/api/files/${OWN_ID}`,
    request(`/api/files/${OWN_ID}`),
    env,
  )

  expect(response.status).toBe(302)
})

test("another user's attachment is not signed", async () => {
  const response = await app.request(
    `${ORIGIN}/api/files/${OTHER_ID}`,
    request(`/api/files/${OTHER_ID}`, {
      token: '',
      cookie: '__Host-murekkep_session=token-primary',
    }),
    env,
  )

  expect(response.status).toBe(404)
  expect(calls.some((url) => url.includes('/object/sign/'))).toBe(false)
})

test('a malformed id is rejected without a session lookup', async () => {
  const response = await app.request(
    `${ORIGIN}/api/files/x`,
    request('/api/files/x', { token: '' }),
    env,
  )

  expect(response.status).toBe(400)
  expect(calls).toEqual([])
})

test('a metadata outage is a 503, not a missing attachment', async () => {
  metadataStatus = 503

  const response = await app.request(
    `${ORIGIN}/api/files/${OWN_ID}`,
    request(`/api/files/${OWN_ID}`, {
      token: '',
      cookie: '__Host-murekkep_session=token-primary',
    }),
    env,
  )

  expect(response.status).toBe(503)
})

test('POST /api/session mirrors the token into an HttpOnly cookie', async () => {
  const response = await app.request(
    `${ORIGIN}/api/session`,
    request('/api/session', { method: 'POST' }),
    env,
  )

  expect(response.status).toBe(204)
  const cookie = response.headers.get('set-cookie') ?? ''
  expect(cookie).toContain('__Host-murekkep_session=token-primary')
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('Secure')
  expect(cookie).toContain('SameSite=Lax')
  expect(cookie).toContain('Path=/')
})

test('POST /api/session refuses a token Supabase rejects', async () => {
  const response = await app.request(
    `${ORIGIN}/api/session`,
    request('/api/session', { method: 'POST', token: 'forged' }),
    env,
  )

  expect(response.status).toBe(401)
  expect(response.headers.get('set-cookie')).toBeNull()
})

test('DELETE /api/session clears the cookie', async () => {
  const response = await app.request(
    `${ORIGIN}/api/session`,
    request('/api/session', { method: 'DELETE', token: '' }),
    env,
  )

  expect(response.status).toBe(204)
  const cookie = response.headers.get('set-cookie') ?? ''
  expect(cookie).toContain('__Host-murekkep_session=;')
  expect(cookie).toContain('Max-Age=0')
})

test('POST /api/session refuses a cross-site request', async () => {
  const response = await app.request(
    `${ORIGIN}/api/session`,
    {
      method: 'POST',
      headers: {
        Origin: 'https://evil.test',
        'Sec-Fetch-Site': 'cross-site',
        Authorization: 'Bearer token-primary',
      },
    },
    env,
  )

  expect(response.status).toBe(403)
  expect(response.headers.get('set-cookie')).toBeNull()
})

test('DELETE /api/session refuses a cross-site request', async () => {
  const response = await app.request(
    `${ORIGIN}/api/session`,
    {
      method: 'DELETE',
      headers: { Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' },
    },
    env,
  )

  expect(response.status).toBe(403)
  expect(response.headers.get('set-cookie')).toBeNull()
})
