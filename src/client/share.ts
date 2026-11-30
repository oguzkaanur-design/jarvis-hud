import { ApiError } from './api'
import { getSupabase } from './supabase'

export type ShareLink = {
  token: string
  url: string
  createdAt: number
  expiresAt: number | null
}

async function shareToken(): Promise<string> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ApiError('Paylaşım için oturum açmalısın.', 401)
  return token
}

async function shareRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await shareToken()
  const response = await fetch(path, {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init?.headers ?? {}),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
    },
  })
  const payload = (await response.json().catch(() => null)) as {
    error?: string
  } | null
  if (!response.ok)
    throw new ApiError(
      payload?.error ?? 'Paylaşım isteği tamamlanamadı.',
      response.status,
    )
  return payload as T
}

/** Creates a public read-only URL with an explicit lifetime. */
export function createShareLink(
  noteId: string,
  expiresInDays = 7,
): Promise<ShareLink> {
  return shareRequest('/api/share', {
    method: 'POST',
    body: JSON.stringify({ noteId, expiresInDays }),
  })
}

/** Lists every link for one note; tokens are owner-scoped on the Worker. */
export async function listShareLinks(noteId: string): Promise<ShareLink[]> {
  const query = new URLSearchParams({ noteId })
  const result = await shareRequest<{ links?: ShareLink[] }>(
    `/api/share?${query.toString()}`,
  )
  return Array.isArray(result.links) ? result.links : []
}

/** Revokes one token without touching the note's other links. */
export async function revokeShareLink(token: string): Promise<void> {
  await shareRequest(`/api/share/${encodeURIComponent(token)}`, {
    method: 'DELETE',
  })
}

/** Revokes every link this account created for the note. */
export async function removeShareLinks(noteId: string): Promise<void> {
  await shareRequest(`/api/share/note/${encodeURIComponent(noteId)}`, {
    method: 'DELETE',
  })
}
