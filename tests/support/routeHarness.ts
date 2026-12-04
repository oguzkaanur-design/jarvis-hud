/** Shared request/fetch scaffolding for the new Worker route tests. */

import type { Env } from '../../src/worker/auth'
import { FakeD1 } from './fakeD1'

export const ORIGIN = 'https://murekkep.example'
export const SUPABASE = 'https://testproject.supabase.co'
export const USER = '11111111-1111-1111-1111-111111111111'
export const OTHER_USER = '22222222-2222-2222-2222-222222222222'
export const TOKEN = 'token-primary'
export const OTHER_TOKEN = 'token-other'

export const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

export function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

export function authHeader(init?: RequestInit): string {
  return new Headers((init?.headers ?? {}) as HeadersInit).get('authorization') ?? ''
}

export function envFor(db: FakeD1, extra: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: async () => new Response('asset') },
    SUPABASE_URL: SUPABASE,
    SUPABASE_PUBLISHABLE_KEY: 'publishable-key',
    SUPABASE_SECRET_KEY: 'secret-key',
    GEMINI_API_KEY: 'gemini-key',
    GROQ_API_KEY: 'groq-key',
    DB: db as unknown as D1Database,
    ...extra,
  } as Env
}

export function request(
  path: string,
  {
    method = 'GET',
    token = TOKEN,
    body,
    form,
    cookie,
  }: {
    method?: string
    token?: string
    body?: unknown
    form?: FormData
    /** Sent as a raw Cookie header; an empty token leaves Authorization out. */
    cookie?: string
  } = {},
): RequestInit {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'Sec-Fetch-Site': 'same-origin',
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  if (cookie) headers.Cookie = cookie
  return {
    method,
    headers,
    ...(form ? { body: form } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  }
}

/**
 * Replaces global fetch for one test. Auth succeeds only for the known tokens;
 * every other Supabase/Gemini/Groq/Storage request goes to `handler`.
 */
export function installFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): () => void {
  const original = globalThis.fetch
  const users = new Map([
    [TOKEN, USER],
    [OTHER_TOKEN, OTHER_USER],
  ])
  globalThis.fetch = (async (input, init) => {
    const url = urlOf(input)
    if (url.startsWith(`${SUPABASE}/auth/v1/user`)) {
      const token = authHeader(init).replace(/^Bearer\s+/i, '')
      const id = users.get(token)
      return id ? json({ id }) : json({ message: 'invalid jwt' }, 401)
    }
    return handler(url, init)
  }) as typeof fetch
  return () => {
    globalThis.fetch = original
  }
}
