import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from 'bun:test'
import * as supabaseModule from '../src/client/supabase'

/**
 * The settings panel must never turn a broken counter into a reassuring 0/200.
 * A real zero is still a zero; a missing field is a protocol error.
 */

mock.module('../src/client/supabase', () => ({
  ...supabaseModule,
  getSupabase: async () => ({
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'test-token' } },
      }),
    },
  }),
}))

const { aiStatus } = await import('../src/client/ai')

let realFetch: typeof fetch
let status = 200
let payload: unknown

beforeEach(() => {
  realFetch = globalThis.fetch
  status = 200
  payload = null
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

afterAll(() => {
  mock.restore()
})

describe('aiStatus', () => {
  test('a real zero stays zero', async () => {
    payload = { gemini: true, groq: false, usedToday: 0, dailyLimit: 200 }

    expect(await aiStatus()).toMatchObject({
      usedToday: 0,
      dailyLimit: 200,
    })
  })

  test('a missing count is an error, not a free day', async () => {
    payload = { gemini: true, groq: false, dailyLimit: 200 }

    await expect(aiStatus()).rejects.toThrow('AI kullanım bilgisi okunamadı.')
  })

  test('a missing daily limit is an error too', async () => {
    payload = { gemini: true, groq: false, usedToday: 3 }

    await expect(aiStatus()).rejects.toThrow('AI kullanım bilgisi okunamadı.')
  })

  test('the Worker error and status reach the caller', async () => {
    status = 503
    payload = {
      error: 'AI kullanım sayacı okunamadı; D1 (DB) bağlantısını kontrol edin.',
    }

    await expect(aiStatus()).rejects.toThrow(
      'AI kullanım sayacı okunamadı; D1 (DB) bağlantısını kontrol edin.',
    )
  })
})
