import { ApiError } from './api'
import { getSupabase } from './supabase'

export type CalendarLink = {
  /** The public HTTPS feed the phone calendar can fetch. */
  url: string
  /** The same URL with webcal:// so iOS opens the subscription dialog. */
  webcalUrl: string
}

/**
 * The feed itself is public-but-signed; only the link request needs the
 * session token. The token is never stored in the app bundle.
 */
export async function loadCalendarLink(): Promise<CalendarLink> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token)
    throw new ApiError('Takvim bağlantısı için oturum açmalısın.', 401)

  const response = await fetch('/api/calendar/link', {
    headers: {
      Authorization: `Bearer ${token}`,
      accept: 'application/json',
    },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const payload = (await response.json().catch(() => null)) as {
    url?: unknown
    webcalUrl?: unknown
    error?: unknown
  } | null
  if (!response.ok)
    throw new ApiError(
      typeof payload?.error === 'string'
        ? payload.error
        : 'Takvim bağlantısı alınamadı.',
      response.status,
    )
  if (
    typeof payload?.url !== 'string' ||
    typeof payload?.webcalUrl !== 'string'
  )
    throw new ApiError('Takvim bağlantısı geçersiz.', 502)
  return { url: payload.url, webcalUrl: payload.webcalUrl }
}
