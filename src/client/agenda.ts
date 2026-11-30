import { ApiError } from './api'
import { getSupabase } from './supabase'

export type AgendaEvent = {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  location: string
}

export type AgendaSource = 'google' | 'outlook'

export type AgendaResponse = {
  configured: boolean
  source: AgendaSource | null
  events: AgendaEvent[]
  day: string
  updatedAt: number | null
  error?: string
  stale?: boolean
}

async function sessionToken(): Promise<string> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ApiError('Ajanda için oturum açmalısın.', 401)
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
        : 'Ajanda isteği tamamlanamadı.',
      response.status,
    )
  }
  if (!payload) throw new ApiError('Ajanda yanıtı okunamadı.', 502)
  return payload
}

export function loadAgenda(
  day: string,
  tz: string,
  force = false,
): Promise<AgendaResponse> {
  const query = new URLSearchParams({ day, tz })
  if (force) query.set('refresh', '1')
  return request<AgendaResponse>(`/api/agenda?${query.toString()}`)
}

export async function saveAgendaFeed(
  url: string,
): Promise<{ configured: true; source: AgendaSource }> {
  return request<{ configured: true; source: AgendaSource }>(
    '/api/agenda/feed',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    },
  )
}

export async function deleteAgendaFeed(): Promise<void> {
  const token = await sessionToken()
  const response = await fetch('/api/agenda/feed', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: unknown
    } | null
    throw new ApiError(
      typeof payload?.error === 'string'
        ? payload.error
        : 'Takvim kaynağı kaldırılamadı.',
      response.status,
    )
  }
}
