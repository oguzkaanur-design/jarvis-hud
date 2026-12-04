import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from 'bun:test'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { FakeD1 } from './support/fakeD1'
import {
  ORIGIN,
  SUPABASE,
  authHeader,
  envFor,
  json,
  request,
  urlOf,
} from './support/routeHarness'

/**
 * The daily quota is the authoritative guard: D1 is required, a quota failure
 * refuses the request, the increment is atomic and a rejected request must not
 * move the counter. Every AI endpoint shares the same policy.
 */

const app = createApp()
const GEMINI_HOST = 'generativelanguage.googleapis.com'
const GROQ_HOST = 'https://api.groq.com/openai/v1/'

/** Frozen so `seed()` and the Worker always agree on the UTC day. */
const day = () => '2026-12-04'

let db: FakeD1
let env: Env
let calls: string[] = []
let realFetch: typeof fetch
let sequence = 0

/** A unique account per test keeps the in-memory minute limiter isolated. */
const freshUser = () => `quota-user-${(sequence += 1)}`

function seed(count: number, user: string) {
  db.tables.set('ai_usage', [{ owner_sub: user, day: day(), count }])
}

function countOf(user: string): number {
  const row = db
    .rows('ai_usage')
    .find((entry) => entry.owner_sub === user && entry.day === day())
  return Number(row?.count ?? 0)
}

const providerCalls = () =>
  calls.filter(
    (url) => url.includes(GEMINI_HOST) || url.startsWith(GROQ_HOST),
  )

const edit = async (token: string): Promise<Response> =>
  app.request(
    `${ORIGIN}/api/ai/edit`,
    request('/api/ai/edit', {
      method: 'POST',
      token,
      body: { text: '# Gündem\n- bütçe', action: 'auto' },
    }),
    env,
  )

beforeEach(() => {
  setSystemTime(new Date('2026-12-04T12:00:00.000Z'))
  db = new FakeD1()
  env = envFor(db)
  calls = []
  realFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = urlOf(input)
    if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
      const token = authHeader(init).replace(/^Bearer\s+/i, '')
      return token ? json({ id: token }) : json({ message: 'invalid jwt' }, 401)
    }
    calls.push(url)
    if (url.includes(GEMINI_HOST))
      return json({
        candidates: [{ content: { parts: [{ text: 'Düzeltilmiş not' }] } }],
      })
    if (url.startsWith(GROQ_HOST))
      return json({
        choices: [{ message: { content: 'Groq yanıtı' } }],
        text: 'Yazıya döküldü',
      })
    if (url.startsWith(`${SUPABASE}/rest/v1/notes?`)) return json([])
    if (url.startsWith(`${SUPABASE}/rest/v1/attachments?`))
      return json([{ id: 'attach-quota-1', name: 'ek.png', mime: 'image/png' }])
    if (url.startsWith(`${SUPABASE}/storage/v1/object/sign/`)) {
      if (init?.method === 'POST')
        return json({
          signedURL: '/object/sign/murekkep-files/attach-quota-1?token=test',
        })
      return new Response(new Uint8Array(1200), { status: 200 })
    }
    return json({ error: 'unexpected request' }, 404)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  setSystemTime()
})

describe('AI daily quota', () => {
  test('counts each allowed request for the signed-in account', async () => {
    const user = freshUser()

    const first = await edit(user)
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ usedToday: 1 })

    const second = await edit(user)
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ usedToday: 2 })

    expect(countOf(user)).toBe(2)
  })

  test('the two hundredth request of the day is still allowed', async () => {
    const user = freshUser()
    seed(199, user)

    const response = await edit(user)

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ usedToday: 200 })
    expect(countOf(user)).toBe(200)
  })

  test('after the ceiling a request is refused and does not move the counter', async () => {
    const user = freshUser()
    seed(200, user)

    const response = await edit(user)

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('3600')
    const body = (await response.json()) as { error?: string }
    expect(body.error).toContain('200')
    expect(countOf(user)).toBe(200)
    expect(providerCalls()).toHaveLength(0)
  })

  test('concurrent requests cannot overshoot the ceiling', async () => {
    const user = freshUser()
    seed(195, user)

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => edit(user)),
    )
    const statuses = responses.map((response) => response.status)

    expect(statuses.filter((status) => status === 200)).toHaveLength(5)
    expect(statuses.filter((status) => status === 429)).toHaveLength(5)
    expect(countOf(user)).toBe(200)
    expect(
      providerCalls().filter((url) => url.includes(GEMINI_HOST)),
    ).toHaveLength(5)
  })

  test('without a D1 binding the request is refused before any provider call', async () => {
    const user = freshUser()
    env = envFor(db, { DB: undefined })

    const response = await edit(user)

    expect(response.status).toBe(503)
    const body = (await response.json()) as { error?: string }
    expect(body.error).toContain('D1')
    expect(calls).toHaveLength(0)
    expect(db.rows('ai_usage')).toHaveLength(0)
  })

  test('a failed quota query is a controlled 503 and is not remembered', async () => {
    const user = freshUser()
    db.failNextFirst = true

    const failed = await edit(user)
    expect(failed.status).toBe(503)
    expect(countOf(user)).toBe(0)
    expect(providerCalls()).toHaveLength(0)

    const retry = await edit(user)
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ usedToday: 1 })
  })

  test('a failed table setup is a 503 and the next request retries it', async () => {
    const user = freshUser()
    db.failNextRun = true

    const failed = await edit(user)
    expect(failed.status).toBe(503)
    expect(countOf(user)).toBe(0)
    expect(providerCalls()).toHaveLength(0)

    const retry = await edit(user)
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ usedToday: 1 })
  })

  test('the status route returns 503 when the read fails', async () => {
    const user = freshUser()
    seed(5, user)
    db.failNextFirst = true

    const response = await app.request(
      `${ORIGIN}/api/ai/status`,
      request('/api/ai/status', { token: user }),
      env,
    )

    expect(response.status).toBe(503)
    const body = (await response.json()) as { usedToday?: number }
    expect(body.usedToday).toBeUndefined()
  })

  test('one account cannot spend another account quota', async () => {
    const first = freshUser()
    const second = freshUser()
    seed(199, first)

    const allowed = await edit(first)
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toMatchObject({ usedToday: 200 })

    const other = await edit(second)
    expect(other.status).toBe(200)
    expect(await other.json()).toMatchObject({ usedToday: 1 })

    expect(countOf(first)).toBe(200)
    expect(countOf(second)).toBe(1)
  })

  test('the status route reports the real count', async () => {
    const user = freshUser()
    seed(7, user)

    const response = await app.request(
      `${ORIGIN}/api/ai/status`,
      request('/api/ai/status', { token: user }),
      env,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      usedToday: 7,
      dailyLimit: 200,
    })
  })

  test('the status route does not report 0 when D1 is missing', async () => {
    const user = freshUser()
    env = envFor(db, { DB: undefined })

    const response = await app.request(
      `${ORIGIN}/api/ai/status`,
      request('/api/ai/status', { token: user }),
      env,
    )

    expect(response.status).toBe(503)
    expect(await response.json()).not.toMatchObject({ usedToday: 0 })
  })
})

describe('every AI endpoint applies the same quota policy', () => {
  const endpoints: { name: string; call: (user: string) => Promise<Response> }[] =
    [
      { name: 'edit', call: (user) => edit(user) },
      {
        name: 'ask',
        call: async (user) =>
          app.request(
            `${ORIGIN}/api/ai/ask`,
            request('/api/ai/ask', {
              method: 'POST',
              token: user,
              body: { question: 'Bütçe ne durumda?' },
            }),
            env,
          ),
      },
      {
        name: 'chat',
        call: async (user) =>
          app.request(
            `${ORIGIN}/api/ai/chat`,
            request('/api/ai/chat', {
              method: 'POST',
              token: user,
              body: { message: 'Merhaba' },
            }),
            env,
          ),
      },
      {
        name: 'ocr',
        call: async (user) =>
          app.request(
            `${ORIGIN}/api/ai/ocr`,
            request('/api/ai/ocr', {
              method: 'POST',
              token: user,
              body: { attachmentId: 'attach-quota-1' },
            }),
            env,
          ),
      },
      {
        name: 'transcribe',
        call: async (user) => {
          const form = new FormData()
          form.append(
            'audio',
            new File([new Uint8Array(1200)], 'not.webm', {
              type: 'audio/webm',
            }),
          )
          return app.request(
            `${ORIGIN}/api/ai/transcribe`,
            request('/api/ai/transcribe', {
              method: 'POST',
              token: user,
              form,
            }),
            env,
          )
        },
      },
    ]

  for (const endpoint of endpoints) {
    test(`${endpoint.name} refuses a full quota and does not touch the counter`, async () => {
      const user = freshUser()
      seed(200, user)
      calls = []

      const response = await endpoint.call(user)

      expect(response.status).toBe(429)
      const body = (await response.json()) as { error?: string }
      expect(body.error).toContain('200')
      expect(countOf(user)).toBe(200)
      expect(providerCalls()).toHaveLength(0)
    })
  }

  for (const endpoint of endpoints) {
    test(`${endpoint.name} counts one allowed request`, async () => {
      const user = freshUser()

      const response = await endpoint.call(user)

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ usedToday: 1 })
      expect(countOf(user)).toBe(1)
    })
  }

  for (const endpoint of endpoints) {
    test(`${endpoint.name} refuses to run without D1`, async () => {
      const user = freshUser()
      env = envFor(db, { DB: undefined })
      calls = []

      const response = await endpoint.call(user)

      expect(response.status).toBe(503)
      expect(providerCalls()).toHaveLength(0)
    })
  }
})
