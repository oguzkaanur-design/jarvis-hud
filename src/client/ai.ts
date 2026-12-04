import { api, ApiError } from './api'
import type { AiProvider } from './prefs'
import { getSupabase } from './supabase'

/** The editor passes the Worker knows how to prompt. */
export type AiAction = 'auto' | 'proofread' | 'edit' | 'table' | 'bullets'

export const AI_ACTIONS: { id: AiAction; label: string; hint: string }[] = [
  {
    id: 'auto',
    label: 'Genel düzenle',
    hint: 'AI notu okuyup kendi karar versin',
  },
  {
    id: 'proofread',
    label: 'Yazım ve noktalama',
    hint: 'Hataları düzelt, anlamı koru',
  },
  { id: 'edit', label: 'Düzenle', hint: 'Daha akıcı ve kısa yaz' },
  { id: 'table', label: 'Tabloya çevir', hint: 'Satır ve sütunlara böl' },
  { id: 'bullets', label: 'Madde listesi', hint: 'Kısa maddelere ayır' },
]

/** How long the panel waits after the Worker rate limits it. */
export const AI_COOLDOWN_SECONDS = 60

/**
 * The Worker checks the token with Supabase before spending Gemini quota, so a
 * signed out tab gets a clear message instead of a wasted request.
 */
async function accessToken(): Promise<string> {
  const client = await getSupabase()
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ApiError('AI editörü için oturum açmalısın.', 401)
  return token
}

/** What the Worker adds so the preview can say which model answered. */
export type AiEditResult = {
  text: string
  model?: string
  usedToday?: number
}

export type AskSource = {
  id: string
  title: string
  updatedAt: number
  score: number
}

export type AskResult = {
  answer: string
  model?: string
  sources: AskSource[]
  usedToday?: number
  indexed?: number
  total?: number
}

export type AiStatus = {
  gemini: boolean
  groq: boolean
  usedToday: number
  dailyLimit: number
}

/** Which providers have a key on the Worker, plus today's account usage. */
export async function aiStatus(): Promise<AiStatus> {
  const token = await accessToken()
  const response = await fetch('/api/ai/status', {
    headers: { Authorization: `Bearer ${token}`, accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const data = (await response.json().catch(() => null)) as
    | (Partial<AiStatus> & { error?: string })
    | null
  if (!response.ok)
    throw new ApiError(data?.error ?? 'AI durumu okunamadı.', response.status)
  // A missing count would otherwise render as a confident 0/200 and invite
  // overuse; the Worker always sends a real count or a 503.
  if (
    typeof data?.usedToday !== 'number' ||
    typeof data?.dailyLimit !== 'number'
  )
    throw new ApiError('AI kullanım bilgisi okunamadı.', 502)
  return {
    gemini: data?.gemini === true,
    groq: data?.groq === true,
    usedToday: data.usedToday,
    dailyLimit: data.dailyLimit,
  }
}

/**
 * Groq answers are tagged `groq:<model>`; Gemini answers carry the bare model
 * id. Older builds may omit the field, hence the neutral fallback.
 */
export function aiSource(model?: string): {
  provider: 'gemini' | 'groq' | 'unknown'
  label: string
  model: string
} {
  const value = (model ?? '').trim()
  if (value.startsWith('groq:'))
    return { provider: 'groq', label: 'Groq', model: value.slice(5) }
  if (value) return { provider: 'gemini', label: 'Gemini', model: value }
  return { provider: 'unknown', label: 'AI', model: '' }
}

/**
 * Runs one pass over the note. The request goes to the Worker, which holds the
 * Gemini and Groq keys; the result is only a suggestion until the user applies
 * it. The Worker only accepts its own pages and a live session, so the request
 * stays same-origin and carries the account's access token.
 */
/** Extracts text from an image/PDF attachment with Gemini vision. */
export async function extractAttachmentText(
  attachmentId: string,
): Promise<string> {
  const token = await accessToken()
  const response = await fetch('/api/ai/ocr', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ attachmentId }),
  })
  const payload = (await response.json().catch(() => null)) as {
    text?: string
    error?: string
  } | null
  if (!response.ok)
    throw new Error(payload?.error ?? 'Belgedeki metin çıkarılamadı.')
  return payload?.text ?? ''
}

/** Sends a short recording to Groq Whisper through the Worker. */
export async function transcribeAudio(
  audio: Blob,
  name = 'kayit.webm',
): Promise<string> {
  const token = await accessToken()
  const form = new FormData()
  form.append('audio', audio, audio instanceof File ? audio.name : name)
  const response = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  const payload = (await response.json().catch(() => null)) as {
    text?: string
    error?: string
  } | null
  if (!response.ok)
    throw new Error(payload?.error ?? 'Ses yazıya çevrilemedi.')
  return payload?.text ?? ''
}

/** Answers a question from the account's own notes, with source ids. */
export async function askNotes(question: string): Promise<AskResult> {
  const token = await accessToken()
  return api<AskResult>('/api/ai/ask', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question }),
  })
}

export async function editWithAi(
  text: string,
  action: AiAction,
  provider: AiProvider = 'auto',
): Promise<AiEditResult> {
  const token = await accessToken()
  const data = await api<AiEditResult>('/api/ai/edit', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text, action, provider }),
  })
  return {
    text: data.text,
    model: data.model,
    usedToday: data.usedToday,
  }
}
