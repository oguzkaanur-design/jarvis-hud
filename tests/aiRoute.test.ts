import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { FakeD1 } from './support/fakeD1'

/**
 * `/api/ai/edit` spends the deployment's Gemini quota, so these tests pin the
 * two guard rails: a visitor without a session never reaches Gemini, and one
 * signed in account cannot loop past the per minute allowance.
 */

const ORIGIN = 'https://murekkep.example'
const SUPABASE = 'https://testproject.supabase.co'
const GEMINI_HOST = 'generativelanguage.googleapis.com'
/** Mirrors AI_RATE_MAX in the worker: ten passes per account per minute. */
const RATE_MAX = 10

const db = new FakeD1()

const env = {
  ASSETS: { fetch: async () => new Response('asset') },
  DB: db,
  SUPABASE_URL: SUPABASE,
  SUPABASE_PUBLISHABLE_KEY: 'publishable-key',
  GEMINI_API_KEY: 'gemini-key',
} as unknown as Env

const app = createApp()

let calls: string[] = []
let sessionUserId = ''
let realFetch: typeof fetch

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const urlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const authHeader = (init?: Parameters<typeof fetch>[1]): string => {
  if (!init?.headers) return ''
  return new Headers(init.headers as HeadersInit).get('authorization') ?? ''
}

async function ask(
  token?: string,
  action = 'proofread',
  requestEnv: Env = env,
  provider?: string,
): Promise<Response> {
  return app.request(
    `${ORIGIN}/api/ai/edit`,
    {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        text: '# Gündem\n- bütçe',
        action,
        ...(provider ? { provider } : {}),
      }),
    },
    requestEnv,
  )
}

const geminiCalls = () => calls.filter((url) => url.includes(GEMINI_HOST))

beforeEach(() => {
  calls = []
  // A fresh account per test: the limiter keeps module state between tests.
  sessionUserId = `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  realFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = urlOf(input)
    calls.push(url)

    if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
      if (authHeader(init) !== `Bearer ${sessionUserId}`)
        return json({ message: 'invalid jwt' }, 401)
      return json({ id: sessionUserId })
    }

    if (url.includes(GEMINI_HOST))
      return json({
        candidates: [{ content: { parts: [{ text: 'Düzeltilmiş not' }] } }],
      })

    return json({ error: 'unexpected request' }, 404)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

describe('POST /api/ai/edit authentication', () => {
  test('a request without a session is refused before Gemini is called', async () => {
    const response = await ask()

    expect(response.status).toBe(401)
    const body = (await response.json()) as { error?: string }
    expect(body.error).toBeString()

    // No token means no Supabase round trip either, let alone a Gemini one.
    expect(calls).toHaveLength(0)
    expect(geminiCalls()).toHaveLength(0)
  })

  test('a token Supabase rejects is refused without reaching Gemini', async () => {
    const response = await ask('expired-token')

    expect(response.status).toBe(401)
    expect(calls).toHaveLength(1)
    expect(geminiCalls()).toHaveLength(0)
  })
})

describe('POST /api/ai/edit model fallback', () => {
  test('a general edit pass is a known action', async () => {
    const response = await ask(sessionUserId, 'auto')
    expect(response.status).toBe(200)
  })

  test('a 503 from one model falls through to the next', async () => {
    const attempts: string[] = []
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      if (url.includes(GEMINI_HOST)) {
        attempts.push(decodeURIComponent(url))
        if (attempts.length === 1)
          return json(
            {
              error: {
                code: 503,
                message: 'This model is currently experiencing high demand.',
                status: 'UNAVAILABLE',
              },
            },
            503,
          )
        return json({
          candidates: [{ content: { parts: [{ text: 'Yoğun güne rağmen düzeltildi' }] } }],
        })
      }
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await ask(sessionUserId)

    expect(response.status).toBe(200)
    expect(attempts).toHaveLength(2)
    expect(attempts[0]).not.toBe(attempts[1])
  })

  test('Groq answers when every Gemini model is overloaded', async () => {
    const groqEnv = { ...env, GROQ_API_KEY: 'groq-key' } as unknown as Env
    const groqBodies: { model?: string; reasoning_effort?: string }[] = []
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      if (url.includes(GEMINI_HOST))
        return json(
          {
            error: {
              code: 503,
              message: 'This model is currently experiencing high demand.',
              status: 'UNAVAILABLE',
            },
          },
          503,
        )
      if (url.startsWith('https://api.groq.com/openai/v1/chat/completions')) {
        groqBodies.push(JSON.parse(String(init?.body ?? '{}')))
        return json({
          choices: [{ message: { content: 'Groq düzenlemesi' } }],
        })
      }
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await ask(sessionUserId, 'auto', groqEnv)

    expect(response.status).toBe(200)
    const body = (await response.json()) as { text?: string; model?: string }
    expect(body.text).toBe('Groq düzenlemesi')
    expect(body.model).toBe('groq:openai/gpt-oss-120b')
    expect(groqBodies).toHaveLength(1)
    expect(groqBodies[0]).toMatchObject({
      model: 'openai/gpt-oss-120b',
      reasoning_effort: 'low',
    })
  })

  test('Groq tries the production models before the Qwen preview', async () => {
    const groqEnv = { ...env, GROQ_API_KEY: 'groq-key' } as unknown as Env
    const models: string[] = []
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      if (url.includes(GEMINI_HOST))
        return json({ error: { code: 503, message: 'overloaded' } }, 503)
      if (url.startsWith('https://api.groq.com/openai/v1/chat/completions')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          model?: string
        }
        models.push(parsed.model ?? '')
        if (models.length < 3)
          return json({ error: { message: 'rate limited' } }, 429)
        return json({ choices: [{ message: { content: 'Qwen yanıtı' } }] })
      }
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await ask(sessionUserId, 'auto', groqEnv)

    expect(response.status).toBe(200)
    expect(models).toEqual([
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
    ])
  })

  test('choosing Groq skips Gemini even when its key works', async () => {
    const both = { ...env, GROQ_API_KEY: 'groq-key' } as unknown as Env
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      if (url.includes(GEMINI_HOST))
        return json({
          candidates: [{ content: { parts: [{ text: 'Gemini' }] } }],
        })
      if (url.startsWith('https://api.groq.com/openai/v1/chat/completions'))
        return json({ choices: [{ message: { content: 'Groq' } }] })
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await ask(sessionUserId, 'auto', both, 'groq')

    expect(response.status).toBe(200)
    expect(((await response.json()) as { model?: string }).model).toStartWith(
      'groq:',
    )
    expect(geminiCalls()).toHaveLength(0)
  })

  test('choosing Gemini never falls through to Groq', async () => {
    const both = { ...env, GROQ_API_KEY: 'groq-key' } as unknown as Env
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      if (url.includes(GEMINI_HOST))
        return json(
          { error: { code: 503, message: 'overloaded' } },
          503,
        )
      if (url.startsWith('https://api.groq.com/openai/v1/chat/completions'))
        return json({ choices: [{ message: { content: 'Groq' } }] })
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await ask(sessionUserId, 'auto', both, 'gemini')

    expect(response.status).toBe(502)
    expect(
      calls.filter((url) =>
        url.startsWith('https://api.groq.com/openai/v1/chat/completions'),
      ),
    ).toHaveLength(0)
  })

  test('the status route reports keys and today\'s usage', async () => {
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await app.request(
      `${ORIGIN}/api/ai/status`,
      { headers: { Authorization: `Bearer ${sessionUserId}` } },
      { ...env, GROQ_API_KEY: 'groq-key' } as unknown as Env,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      gemini: true,
      groq: true,
      usedToday: 0,
      dailyLimit: 200,
    })
  })

  test('when every model is overloaded the message says so', async () => {
    globalThis.fetch = (async (input, init) => {
      const url = urlOf(input)
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
        if (authHeader(init) !== `Bearer ${sessionUserId}`)
          return json({ message: 'invalid jwt' }, 401)
        return json({ id: sessionUserId })
      }
      if (url.includes(GEMINI_HOST))
        return json(
          {
            error: {
              code: 503,
              message: 'This model is currently experiencing high demand.',
              status: 'UNAVAILABLE',
            },
          },
          503,
        )
      return json({ error: 'unexpected request' }, 404)
    }) as typeof fetch

    const response = await ask(sessionUserId)

    expect(response.status).toBe(502)
    const body = (await response.json()) as { error?: string }
    expect(body.error).toContain('yoğun')
    expect(geminiCalls().length).toBeGreaterThan(1)
  })
})

describe('POST /api/ai/edit rate limit', () => {
  test('the eleventh request from one account is refused with 429', async () => {
    for (let i = 1; i <= RATE_MAX; i += 1) {
      const allowed = await ask(sessionUserId)
      expect(allowed.status).toBe(200)
      expect(await allowed.json()).toMatchObject({
        text: 'Düzeltilmiş not',
        model: expect.any(String),
      })
    }

    const blocked = await ask(sessionUserId)
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
    const body = (await blocked.json()) as { error?: string }
    expect(body.error).toBeString()

    // Only the ten allowed passes were billed to Gemini.
    expect(geminiCalls()).toHaveLength(RATE_MAX)

    // The minute limiter stopped the eleventh call before the daily counter.
    const usage = db
      .rows('ai_usage')
      .find((row) => row.owner_sub === sessionUserId)
    expect(usage?.count).toBe(RATE_MAX)
  })
})
