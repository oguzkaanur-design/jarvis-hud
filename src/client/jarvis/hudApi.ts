import { ApiError } from '../api'
import { getSupabase } from '../supabase'

/**
 * Worker-backed HUD services. These routes are not part of the local `api()`
 * shim: RSS, markets, home control and chat all need the deployment's network
 * access and secrets, so they go straight to the Worker with the session token.
 */

async function sessionToken(): Promise<string> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ApiError('Bu widget için oturum açmalısın.', 401)
  return token
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await sessionToken()
  const response = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      accept: 'application/json',
      ...(init?.headers ?? {}),
    },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: unknown })
    | null
  if (!response.ok) {
    throw new ApiError(
      typeof payload?.error === 'string'
        ? payload.error
        : 'İstek tamamlanamadı.',
      response.status,
    )
  }
  if (!payload) throw new ApiError('Sunucu yanıtı okunamadı.', 502)
  return payload
}

export type FeedItem = {
  title: string
  link: string
  source: string
  publishedAt: number
}

export type FeedResult = {
  title: string
  url: string
  items: FeedItem[]
  fetchedAt: number
}

export function loadFeed(url: string): Promise<FeedResult> {
  return request<FeedResult>(`/api/feed?url=${encodeURIComponent(url)}`)
}

export type MarketQuote = {
  id: 'usd' | 'eur' | 'btc' | 'eth'
  label: string
  price: number
  change: number | null
}

export type MarketsResult = { quotes: MarketQuote[]; updatedAt: number }

export function loadMarkets(): Promise<MarketsResult> {
  return request<MarketsResult>('/api/markets')
}

export type RatesResult = {
  base: 'TRY'
  rates: Record<string, number>
  updatedAt: number
  source: 'frankfurter' | 'er-api'
}

/** Lira cross rates for the finance tab; cached for a minute in the Worker. */
export function loadRates(): Promise<RatesResult> {
  return request<RatesResult>('/api/rates')
}

export type HomeDevice = {
  id: string
  name: string
  kind: 'light' | 'switch'
  on: boolean
  room?: string
}

export type HomeResult = {
  configured: boolean
  source: 'homeassistant' | 'tapo' | null
  devices: HomeDevice[]
  hint?: string
  error?: string
}

export function loadHome(): Promise<HomeResult> {
  return request<HomeResult>('/api/home')
}

export function toggleHomeDevice(id: string, on: boolean): Promise<HomeResult> {
  return request<HomeResult>('/api/home/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, on }),
  })
}

export type ChatTurn = { role: 'user' | 'assistant'; text: string }

export type ChatReply = {
  answer: string
  model?: string
  usedToday?: number
}

export function chatWithJarvis(
  message: string,
  context: string,
  history: ChatTurn[],
): Promise<ChatReply> {
  return request<ChatReply>('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, context, history }),
  })
}
