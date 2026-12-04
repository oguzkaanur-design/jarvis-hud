import { Hono } from 'hono'
import type { Env } from './auth'
import {
  AI_DAILY_MAX,
  aiQuota,
  readAiUsage,
  type QuotaDenied,
} from './aiQuota'
import {
  buildCalendarFeed,
  calendarToken,
  verifyCalendarToken,
} from './calendar'
import {
  deleteAgendaFeed,
  loadAgenda,
  saveAgendaFeed,
  validateAgendaFeed,
} from './agenda'
import {
  buildContext,
  embeddingText,
  notePlainText,
  rankNotes,
  type NoteDoc,
  type VectorRow,
} from './semantic'
import type {
  WeatherCurrent,
  WeatherDay,
  WeatherForecast,
  WeatherHour,
} from '../shared/types'
import {
  loadFeed,
  loadHome,
  loadMarkets,
  loadRates,
  toggleHome,
} from './hudData'

const BUCKET = 'murekkep-files'
/** HttpOnly mirror of the Supabase access token, for plain <img>/PDF requests. */
const SESSION_COOKIE = '__Host-murekkep_session'
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
/** How long a minted storage link stays valid; each Worker redirect is no-store. */
const SIGNED_TTL_SECONDS = 300

const baseUrl = (env: Env): string =>
  (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')

/**
 * Signed links are reusable for a few minutes, so an image-heavy note does not
 * mint one link per thumbnail. The map is bounded: a deployment only ever keeps
 * the most recent handful of attachments warm.
 */
const signed = new Map<string, { url: string; expires: number }>()

/* -------------------------------- AI editor ------------------------------- */

const AI_MAX_CHARS = 24_000
const AI_TIMEOUT_MS = 45_000
const GROQ_TIMEOUT_MS = 20_000
const AI_RATE_WINDOW_MS = 60_000
const AI_RATE_MAX = 10
const AI_RATE_USERS = 500
const AI_AUTH_TIMEOUT_MS = 5_000
/** The one rejection shape every AI endpoint uses for a quota decision. */
function quotaFailure(result: QuotaDenied): Response {
  return new Response(JSON.stringify({ error: result.error }), {
    status: result.status,
    headers: {
      'content-type': 'application/json',
      'Cache-Control': 'no-store',
      ...(result.retryAfter ? { 'Retry-After': result.retryAfter } : {}),
    },
  })
}

/* ----------------------------- semantic notes ----------------------------- */

const AI_EMBED_MODEL = 'gemini-embedding-001'
const AI_EMBED_DIM = 768
const AI_INDEX_LIMIT = 120
const AI_INDEX_BATCH = 24

const vectorReady = new WeakMap<D1Database, Promise<void>>()

function ensureVectors(env: Env): Promise<void> {
  const db = env.DB
  if (!db) return Promise.resolve()
  const existing = vectorReady.get(db)
  if (existing) return existing
  const ready = db
    .prepare(
      'create table if not exists note_vectors (owner_sub text not null, note_id text not null, updated_at integer not null, vector text not null, primary key (owner_sub, note_id))',
    )
    .run()
    .then(() => undefined)
    .catch(() => {
      vectorReady.delete(db)
    })
  vectorReady.set(db, ready)
  return ready
}

async function loadVectors(env: Env, userId: string): Promise<VectorRow[]> {
  if (!env.DB) return []
  try {
    await ensureVectors(env)
    const result = await env.DB.prepare(
      'select note_id, updated_at, vector from note_vectors where owner_sub = ?',
    )
      .bind(userId)
      .all<{ note_id: string; updated_at: number; vector: string }>()
    const rows: VectorRow[] = []
    for (const row of result.results ?? []) {
      try {
        const vector = JSON.parse(row.vector) as unknown
        if (Array.isArray(vector) && vector.every((value) => typeof value === 'number'))
          rows.push({
            note_id: row.note_id,
            updated_at: row.updated_at,
            vector: vector as number[],
          })
      } catch {
        // A corrupt row is rebuilt the next time its note changes.
      }
    }
    return rows
  } catch {
    return []
  }
}

async function saveVectors(
  env: Env,
  userId: string,
  rows: { note: NoteDoc; vector: number[] }[],
): Promise<void> {
  if (!env.DB || !rows.length) return
  await ensureVectors(env)
  const statements = rows.map((row) =>
    env.DB!.prepare(
      'insert into note_vectors (owner_sub, note_id, updated_at, vector) values (?, ?, ?, ?) on conflict(owner_sub, note_id) do update set updated_at = excluded.updated_at, vector = excluded.vector',
    ).bind(userId, row.note.id, row.note.updated_at, JSON.stringify(row.vector)),
  )
  await env.DB.batch(statements)
}

/* ----------------------------- share links ------------------------------- */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function fetchNoteForShare(
  env: Env,
  id: string,
): Promise<{ title: string; body: string; updated_at: number } | null> {
  const base = baseUrl(env)
  const secret = (env.SUPABASE_SECRET_KEY ?? '').trim()
  if (!base || !secret) return null
  const query = new URLSearchParams({
    select: 'title,body,updated_at',
    id: `eq.${id}`,
    deleted: 'eq.false',
    limit: '1',
  })
  const response = await fetch(`${base}/rest/v1/notes?${query.toString()}`, {
    headers: { apikey: secret, Authorization: `Bearer ${secret}` },
  })
  if (!response.ok) return null
  const rows = (await response.json().catch(() => null)) as
    | { title?: string; body?: string; updated_at?: number }[]
    | null
  const row = rows?.[0]
  if (!row || typeof row.title !== 'string' || typeof row.body !== 'string')
    return null
  return { title: row.title, body: row.body, updated_at: row.updated_at ?? 0 }
}

/** Reads the account's live notes with the server key; never trusts a body id. */
async function fetchSemanticNotes(
  env: Env,
  userId: string,
  token: string,
): Promise<NoteDoc[]> {
  const base = baseUrl(env)
  const secret = (env.SUPABASE_SECRET_KEY ?? '').trim()
  const publishable = (env.SUPABASE_PUBLISHABLE_KEY ?? '').trim()
  const key = secret || publishable
  if (!base || !key) throw new Error('Notlar okunamadı: Supabase yapılandırması eksik.')
  const query = new URLSearchParams({
    select: 'id,title,body,updated_at',
    owner_sub: `eq.${userId}`,
    deleted: 'eq.false',
    order: 'updated_at.desc',
    limit: '300',
  })
  const response = await fetch(`${base}/rest/v1/notes?${query.toString()}`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${secret || token}`,
      accept: 'application/json',
    },
  })
  if (!response.ok) throw new Error('Notlar okunamadı.')
  const rows = (await response.json().catch(() => null)) as unknown
  if (!Array.isArray(rows)) return []
  return rows
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null
      const note = raw as Record<string, unknown>
      if (
        typeof note.id !== 'string' ||
        typeof note.title !== 'string' ||
        typeof note.body !== 'string' ||
        typeof note.updated_at !== 'number'
      )
        return null
      return {
        id: note.id,
        title: note.title,
        body: note.body,
        updated_at: note.updated_at,
      }
    })
    .filter((note): note is NoteDoc => note !== null)
}

type EmbedPayload = {
  embeddings?: { values?: number[] }[]
  error?: { message?: string }
}

/** One batch request; the embedding model accepts several notes at once. */
async function embedTexts(
  key: string,
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
): Promise<number[][]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${AI_EMBED_MODEL}:batchEmbedContents`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: texts.map((text) => ({
            model: `models/${AI_EMBED_MODEL}`,
            content: { parts: [{ text }] },
            taskType,
            outputDimensionality: AI_EMBED_DIM,
          })),
        }),
        signal: controller.signal,
      },
    )
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as EmbedPayload | null
      if (detail?.error?.message)
        console.warn('embedding-error', response.status, detail.error.message.slice(0, 200))
      throw new Error(
        response.status === 429
          ? 'Anlamsal arama kotası doldu; biraz sonra tekrar dene.'
          : 'Notlar anlamsal aramaya hazırlanamadı.',
      )
    }
    const payload = (await response.json()) as EmbedPayload
    const vectors = (payload.embeddings ?? []).map((item) =>
      Array.isArray(item.values) ? item.values : [],
    )
    if (
      vectors.length !== texts.length ||
      vectors.some((vector) => vector.length === 0)
    )
      throw new Error('Anlamsal arama vektörü alınamadı.')
    return vectors
  } finally {
    clearTimeout(timer)
  }
}

async function indexNotes(
  env: Env,
  key: string,
  userId: string,
  notes: NoteDoc[],
): Promise<{ indexed: number; total: number }> {
  const existing = new Map(
    (await loadVectors(env, userId)).map((row) => [row.note_id, row.updated_at]),
  )
  const stale = notes
    .filter((note) => existing.get(note.id) !== note.updated_at)
    .slice(0, AI_INDEX_LIMIT)
  let indexed = 0
  for (let start = 0; start < stale.length; start += AI_INDEX_BATCH) {
    const batch = stale.slice(start, start + AI_INDEX_BATCH)
    const vectors = await embedTexts(
      key,
      batch.map((note) => embeddingText(note)),
      'RETRIEVAL_DOCUMENT',
    )
    await saveVectors(
      env,
      userId,
      batch.map((note, index) => ({ note, vector: vectors[index]! })),
    )
    indexed += batch.length
  }
  return { indexed, total: notes.length }
}

/**
 * The route spends the deployment's Gemini quota, so it only answers the app's
 * own pages. Browsers label their fetches: a matching Origin is required, and
 * `Sec-Fetch-Site` (when the browser sends it) must say same-origin. A script
 * that only knows the URL cannot send either header.
 */
function sameOriginRequest(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return false
  const origin = request.headers.get('origin')
  if (!origin) return false
  try {
    return new URL(origin).origin === new URL(request.url).origin
  } catch {
    return false
  }
}

/** The bearer token alone; a different scheme is not a session. */
function bearerToken(request: Request): string {
  const match = /^Bearer\s+(\S+)$/i.exec((request.headers.get('authorization') ?? '').trim())
  return match ? match[1]! : ''
}

/** The session cookie, because an <img src> cannot send an Authorization header. */
function cookieToken(request: Request): string {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0 || part.slice(0, index).trim() !== SESSION_COOKIE) continue
    try {
      return decodeURIComponent(part.slice(index + 1).trim())
    } catch {
      return ''
    }
  }
  return ''
}

const sessionCookie = (token: string): string =>
  `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600`

type SessionCheck =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 503; error: string }

/**
 * Asks Supabase whether the browser's access token still belongs to a live
 * session. The AI pass is billed to this deployment, so a signed out visitor
 * must not reach Gemini. Checking a token only needs the publishable key, which
 * the browser already has; no secret is involved.
 */
async function aiSession(env: Env, token: string): Promise<SessionCheck> {
  if (!token)
    return { ok: false, status: 401, error: 'Bu işlem için oturum açmalısın.' }

  const base = baseUrl(env)
  const key = (env.SUPABASE_PUBLISHABLE_KEY ?? '').trim()
  if (!base || !key)
    return {
      ok: false,
      status: 503,
      error: 'Oturum doğrulanamadı: SUPABASE_URL ve SUPABASE_PUBLISHABLE_KEY tanımlı olmalı.',
    }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_AUTH_TIMEOUT_MS)
  try {
    const response = await fetch(`${base}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403)
      return { ok: false, status: 401, error: 'Oturum sona ermiş. Yeniden giriş yap.' }
    if (!response.ok)
      return {
        ok: false,
        status: 503,
        error: 'Oturum doğrulanamadı; biraz sonra tekrar dene.',
      }
    const user = (await response.json().catch(() => null)) as {
      id?: unknown
    } | null
    if (typeof user?.id !== 'string' || !user.id)
      return { ok: false, status: 401, error: 'Oturum doğrulanamadı.' }
    return { ok: true, userId: user.id }
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Oturum doğrulanamadı; biraz sonra tekrar dene.',
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fixed one-minute window per account. Isolates are short lived, so this is a
 * best-effort brake rather than an account; it still stops one signed-in user
 * from looping over the route or sharing a connection with other users.
 * Returns 0 when the call may proceed, otherwise the seconds to wait.
 */
const aiHits = new Map<string, { count: number; reset: number }>()

function aiRateLimited(userId: string): number {
  const now = Date.now()
  const entry = aiHits.get(userId)
  if (!entry || entry.reset <= now) {
    if (aiHits.size >= AI_RATE_USERS) aiHits.clear()
    aiHits.set(userId, { count: 1, reset: now + AI_RATE_WINDOW_MS })
    return 0
  }
  if (entry.count >= AI_RATE_MAX)
    return Math.max(1, Math.ceil((entry.reset - now) / 1000))
  entry.count += 1
  return 0
}

/** One instruction per editor button; the note follows it in the prompt. */
const AI_INSTRUCTIONS: Record<string, string> = {
  auto:
    'Notu bir editör gibi baştan sona ele al: ne anlatıldığını anla, yazım, dilbilgisi ve noktalama hatalarını düzelt, gereksiz tekrarları at, uzun ve devrik cümleleri böl, okunabilirliği artır. Yapı uygunsa maddeleri listeye, karşılaştırmalı bilgileri tabloya çevir; başlıkları, listeleri ve biçimlendirmeyi koru. Bilgi ekleme, çıkarma veya yorum katma; yalnızca metni daha iyi hâle getir.',
  proofread:
    'Yazım, dilbilgisi ve noktalama hatalarını düzelt. Cümleleri gereksiz yere yeniden yazma; anlamı ve üslubu değiştirme, yalnızca yanlışları gider. Var olan satır sonlarını, başlıkları, listeleri ve biçimlendirmeyi koru.',
  edit:
    'Metni daha akıcı ve okunur hâle getir: gereksiz tekrarları at, uzun cümleleri böl, devrik cümleleri düzelt. Bilgi ekleme, çıkarma veya yorum katma. Başlıkları, listeleri ve tabloları olduğu gibi koru.',
  table:
    'İçeriği Markdown tablosuna çevir. İlk satır sütun başlıkları, ikinci satır ayırıcı (---) olsun; her satır aynı sayıda hücre taşısın ve hücreler kısa kalsın. İçerik tabloya uymuyorsa en anlamlı sütunları sen seç, bilgi uydurma.',
  bullets:
    'İçeriği Markdown madde listesine çevir. Her madde tek satır ve kısa olsun; gerekiyorsa alt maddeler kullan. Sıralı bir akış varsa numaralı liste kullan. Bilgi ekleme veya çıkarma.',
}

const AI_CHAT_SYSTEM = [
  'Sen Jarvis: kullanıcının kişisel asistanı ve Mürekkep kokpitinin Türkçe sohbet asistanısın.',
  'Sana verilen BAĞLAM (hava, takvim, cihaz) ve kısa SOHBET dışında kişisel bilgi uydurma.',
  'Bağlamda olmayan genel bir soruda kendi bilginle kısa cevap verebilirsin; emin değilsen bunu söyle.',
  'Kısa, doğrudan ve samimi yaz. Madde işaretlerini yalnızca liste gerekiyorsa kullan.',
  'Türkçe yanıt ver; anahtar, şifre veya bağlantı uydurma.',
].join(' ')

const AI_CHAT_INSTRUCTION =
  'Kullanıcının son mesajını yanıtla. Yalnızca yanıt metnini yaz; “İşte yanıt” gibi girişler, kod bloğu çitleri veya tırnak ekleme.'

const AI_ASK_SYSTEM = [
  'Sen Mürekkep not uygulamasının Türkçe soru-cevap asistanısın.',
  'Yalnızca sana verilen not alıntılarına dayanarak cevap ver; dış bilgi kullanma.',
  'Her bilgi parçasının sonunda kaynak numarasını [1] biçiminde göster.',
  'Cevap notlarda yoksa açıkça “Notlarında bunu bulamadım” de.',
  'Kısa, doğrudan ve Türkçe yaz; notlarda olmayan bilgi uydurma.',
].join(' ')

const AI_SYSTEM = [
  'Sen Mürekkep not uygulamasının Türkçe editörüsün.',
  'Yalnızca verilen notu istenen biçime getirirsin.',
  'Yanıtın sadece düzenlenmiş notun kendisi olsun: açıklama, giriş cümlesi, "İşte düzenlenmiş not" gibi ifadeler, kod bloğu çitleri veya tırnak ekleme.',
  'Notta olmayan bilgi uydurma; özel adları, sayıları, tarihleri, bağlantıları ve etiketleri koru.',
].join(' ')

/** Model ids to try: a 404 means this key cannot see that model. */
function aiModels(env: Env): string[] {
  const configured = (env.GEMINI_MODEL ?? '').trim()
  // Newest Flash first, then older/alias models. A 503 usually means one
  // model is out of capacity, so the caller walks this list.
  const fallback = [
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-flash-latest',
    'gemini-3.5-flash-lite',
  ]
  return Array.from(new Set([configured, ...fallback].filter(Boolean)))
}

/** Models sometimes wrap the answer in a fence even when told not to. */
function stripFence(value: string): string {
  const text = value.trim()
  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n```$/.exec(text)
  return (fenced ? fenced[1]! : text).trim()
}

type GeminiPayload = {
  candidates?: { content?: { parts?: { text?: string }[] } }[]
  promptFeedback?: { blockReason?: string }
}

/** Only the statuses the editor panel can show; Hono accepts these as-is. */
type AiStatus = 400 | 422 | 502 | 503 | 504

type AiAttempt =
  | { ok: true; text: string }
  | { ok: false; status: AiStatus; tryNext: boolean; error: string }

async function askGemini(
  key: string,
  model: string,
  instruction: string,
  note: string,
  system = AI_SYSTEM,
  label = 'NOT',
): Promise<AiAttempt> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [
            {
              role: 'user',
              parts: [{ text: `${instruction}\n\n--- ${label} ---\n${note}` }],
            },
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
        }),
        signal: controller.signal,
      },
    )

    if (response.status === 404)
      return { ok: false, status: 502, tryNext: true, error: 'Model bulunamadı.' }

    if (!response.ok) {
      const status = response.status
      const detail = (await response.json().catch(() => null)) as
        | { error?: { message?: string; status?: string } }
        | null
      // 503/5xx means this model is overloaded, not that the key is wrong:
      // another model in the list may answer right away.
      const overloaded =
        status === 500 || status === 502 || status === 503 || status === 504
      const message =
        status === 429
          ? 'AI kotası doldu; biraz sonra tekrar dene.'
          : status === 400 || status === 401 || status === 403
            ? 'Gemini anahtarı geçersiz ya da bu model için yetkili değil.'
            : overloaded
              ? 'Gemini şu anda yoğun (model kapasitesi); biraz sonra tekrar dene.'
              : 'Gemini servisi yanıt vermedi.'
      if (detail?.error?.message)
        console.warn('gemini-error', status, detail.error.message.slice(0, 200))
      return {
        ok: false,
        status: 502,
        tryNext: overloaded,
        error: `${message} (${status})`,
      }
    }

    const payload = (await response.json()) as GeminiPayload
    if (payload.promptFeedback?.blockReason)
      return {
        ok: false,
        status: 422,
        tryNext: false,
        error: 'Not, AI güvenlik filtresine takıldı.',
      }

    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim()
    const clean = stripFence(text)
    if (!clean)
      return { ok: false, status: 502, tryNext: false, error: 'AI boş yanıt döndü.' }
    return { ok: true, text: clean }
  } catch (cause) {
    const aborted = cause instanceof Error && cause.name === 'AbortError'
    return {
      ok: false,
      status: aborted ? 504 : 502,
      tryNext: false,
      error: aborted ? 'AI yanıtı zaman aşımına uğradı.' : 'AI servisine ulaşılamadı.',
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Groq's free tier is the fallback when Gemini's models are congested. */
function groqModels(env: Env): string[] {
  const configured = (env.GROQ_MODEL ?? '').trim()
  const fallback = [
    // Best quality per token is first; the 20B model is the quickest of the
    // three, and Qwen 3.8 27B is still a preview model with its own quota.
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b',
  ]
  return Array.from(new Set([configured, ...fallback].filter(Boolean)))
}

type GroqPayload = {
  choices?: { message?: { content?: string } }[]
}

/** Same one-shot prompt, but through Groq's OpenAI-compatible endpoint. */
async function askGroq(
  key: string,
  model: string,
  instruction: string,
  note: string,
  system = AI_SYSTEM,
  label = 'NOT',
): Promise<AiAttempt> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GROQ_TIMEOUT_MS)
  try {
    const response = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 4096,
          // GPT-OSS reasons before answering; "low" keeps the pass quick
          // enough to feel like an inline edit. Qwen 3.8 defaults to none.
          ...(model.startsWith('openai/gpt-oss-')
            ? { reasoning_effort: 'low' }
            : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: `${instruction}\n\n--- ${label} ---\n${note}` },
          ],
        }),
        signal: controller.signal,
      },
    )

    if (response.status === 404)
      return { ok: false, status: 502, tryNext: true, error: 'Model bulunamadı.' }

    if (!response.ok) {
      const status = response.status
      const detail = (await response.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null
      if (detail?.error?.message)
        console.warn('groq-error', status, detail.error.message.slice(0, 200))
      const retryable = status === 429 || status >= 500
      const message =
        status === 429
          ? 'Groq kotası doldu; biraz sonra tekrar dene.'
          : status === 401 || status === 403
            ? 'Groq anahtarı geçersiz.'
            : retryable
              ? 'Groq şu anda yoğun; biraz sonra tekrar dene.'
              : 'Groq yanıt vermedi.'
      return {
        ok: false,
        status: 502,
        tryNext: retryable,
        error: `${message} (${status})`,
      }
    }

    const payload = (await response.json()) as GroqPayload
    const clean = stripFence(payload.choices?.[0]?.message?.content ?? '')
    if (!clean)
      return { ok: false, status: 502, tryNext: true, error: 'AI boş yanıt döndü.' }
    return { ok: true, text: clean }
  } catch (cause) {
    const aborted = cause instanceof Error && cause.name === 'AbortError'
    return {
      ok: false,
      status: aborted ? 504 : 502,
      tryNext: false,
      error: aborted ? 'AI yanıtı zaman aşımına uğradı.' : 'AI servisine ulaşılamadı.',
    }
  } finally {
    clearTimeout(timer)
  }
}

/* ---------------------------------- OCR ---------------------------------- */

type AttachmentMeta = { id: string; name: string; mime: string }

type AttachmentLookup =
  | { ok: true; meta: AttachmentMeta | null }
  | { ok: false }

/** A missing row and an unreachable Supabase are different answers. */
async function lookupAttachment(
  env: Env,
  userId: string,
  id: string,
): Promise<AttachmentLookup> {
  const base = baseUrl(env)
  const secret = (env.SUPABASE_SECRET_KEY ?? '').trim()
  if (!base || !secret) return { ok: false }
  const query = new URLSearchParams({
    select: 'id,name,mime',
    id: `eq.${id}`,
    owner_sub: `eq.${userId}`,
    limit: '1',
  })
  const response = await fetch(`${base}/rest/v1/attachments?${query.toString()}`, {
    headers: { apikey: secret, Authorization: `Bearer ${secret}` },
  })
  if (!response.ok) return { ok: false }
  const rows = (await response.json().catch(() => null)) as AttachmentMeta[] | null
  return { ok: true, meta: rows?.[0] ?? null }
}

async function attachmentMeta(env: Env, userId: string, id: string): Promise<AttachmentMeta | null> {
  const result = await lookupAttachment(env, userId, id)
  return result.ok ? result.meta : null
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk)
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  return btoa(binary)
}

type OcrAttempt =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string }

/** Gemini reads the image/PDF and returns its text; no file leaves Supabase. */
async function ocrAttachment(
  env: Env,
  key: string,
  mime: string,
  data: string,
): Promise<OcrAttempt> {
  const instruction =
    'Görseldeki ya da belgedeki tüm okunabilir metni olduğu gibi çıkar. Özetleme, yorum ekleme, başlık uydurma; satır sonlarını ve listeleri koru. Metin yoksa boş yanıt ver.'
  for (const model of aiModels(env)) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: instruction },
                  { inlineData: { mimeType: mime, data } },
                ],
              },
            ],
            generationConfig: { temperature: 0, maxOutputTokens: 4096 },
          }),
          signal: controller.signal,
        },
      )
      if (!response.ok) continue
      const payload = (await response.json()) as GeminiPayload
      const text = (payload.candidates?.[0]?.content?.parts ?? [])
        .map((part) => part.text ?? '')
        .join('')
        .trim()
      return { ok: true, text, model }
    } catch {
      // Try the next model; a timeout on one does not mean the file is bad.
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, error: 'Belgedeki metin çıkarılamadı.' }
}

async function signAttachment(env: Env, id: string): Promise<string | null> {
  const base = baseUrl(env)
  const secret = (env.SUPABASE_SECRET_KEY ?? '').trim()
  if (!base || !secret) return null

  const cached = signed.get(id)
  if (cached && cached.expires > Date.now()) return cached.url

  const response = await fetch(
    `${base}/storage/v1/object/sign/${BUCKET}/${encodeURIComponent(id)}`,
    {
      method: 'POST',
      headers: {
        apikey: secret,
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: SIGNED_TTL_SECONDS }),
    },
  )
  if (!response.ok) return null

  const payload = (await response.json().catch(() => null)) as
    | { signedURL?: string }
    | null
  const path = payload?.signedURL
  if (!path) return null
  const url = `${base}/storage/v1${path.startsWith('/') ? path : `/${path}`}`
  if (signed.size > 500) signed.clear()
  signed.set(id, {
    url,
    expires: Date.now() + (SIGNED_TTL_SECONDS - 20) * 1000,
  })
  return url
}

/* ------------------------------ legacy D1 ------------------------------ */

const LEGACY_ID = /^[A-Za-z0-9_-]{8,64}$/

function legacyValue(
  row: Record<string, unknown>,
  keys: string[],
): unknown {
  for (const key of keys) {
    const value = row[key]
    if (value !== undefined && value !== null) return value
  }
  return undefined
}

const legacyText = (row: Record<string, unknown>, keys: string[]): string => {
  const value = legacyValue(row, keys)
  return typeof value === 'string' ? value : ''
}

const legacyFlag = (row: Record<string, unknown>, keys: string[]): boolean => {
  const value = legacyValue(row, keys)
  return value === true || value === 1 || value === '1' || value === 'true'
}

const legacyStamp = (value: unknown, fallback: number): number => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  // Older rows often stored seconds; the app works in milliseconds.
  return parsed < 1_000_000_000_000 ? parsed * 1000 : parsed
}

function legacyJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

const legacyStrings = (value: unknown): string[] => {
  const parsed = legacyJson(value)
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === 'string')
    : []
}

const legacyArray = (value: unknown): unknown[] => {
  const parsed = legacyJson(value)
  return Array.isArray(parsed) ? parsed : []
}

/**
 * Reads whatever the pre-Supabase build left in D1. The old schema is not
 * known to this Worker any more, so the table is discovered and columns are
 * matched by their common names; anything unreadable is skipped instead of
 * failing the whole export.
 */
async function readLegacy(db: D1Database) {
  const listed = await db
    .prepare(
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%'",
    )
    .all<{ name: string }>()
  const tables = (listed.results ?? []).map((row) => row.name)
  const notes: Record<string, unknown>[] = []
  const notebooks: Record<string, unknown>[] = []
  const now = Date.now()

  for (const table of tables) {
    if (!/^[A-Za-z0-9_]+$/.test(table)) continue
    const lower = table.toLowerCase()
    let columns: string[] = []
    try {
      const info = await db
        .prepare(`pragma table_info("${table}")`)
        .all<{ name: string }>()
      columns = (info.results ?? []).map((row) => row.name)
    } catch {
      continue
    }
    const has = (name: string) => columns.includes(name)
    const isNotebooks = lower === 'notebooks' || lower === 'notebook'
    const isNotes =
      lower === 'notes' || lower === 'note' || (has('title') && has('body'))
    if (!isNotes && !isNotebooks) continue

    let rows: Record<string, unknown>[] = []
    try {
      const result = await db
        .prepare(`select * from "${table}" limit 5000`)
        .all<Record<string, unknown>>()
      rows = result.results ?? []
    } catch {
      continue
    }

    for (const row of rows) {
      if (isNotebooks) {
        const name = legacyText(row, ['name', 'title'])
        if (!name) continue
        const id = legacyText(row, ['id'])
        notebooks.push({
          id: LEGACY_ID.test(id) ? id : crypto.randomUUID(),
          name: name.slice(0, 120),
          deleted: legacyFlag(row, ['deleted']),
          createdAt: legacyStamp(
            legacyValue(row, ['created_at', 'createdAt']),
            now,
          ),
          updatedAt: legacyStamp(
            legacyValue(row, ['updated_at', 'updatedAt']),
            now,
          ),
        })
        continue
      }

      const id = legacyText(row, ['id', 'note_id'])
      notes.push({
        id: LEGACY_ID.test(id) ? id : crypto.randomUUID(),
        title: legacyText(row, ['title']),
        body: legacyText(row, ['body', 'content', 'text']),
        tags: legacyStrings(legacyValue(row, ['tags'])),
        folder: legacyText(row, ['folder', 'notebook']),
        color: legacyText(row, ['color']) || 'none',
        ink: legacyArray(legacyValue(row, ['ink', 'strokes'])),
        template: legacyText(row, ['template']) || 'blank',
        pageColor: legacyText(row, ['page_color', 'pageColor']) || 'default',
        pinned: legacyFlag(row, ['pinned']),
        archived: legacyFlag(row, ['archived']),
        deleted: legacyFlag(row, ['deleted']),
        createdAt: legacyStamp(
          legacyValue(row, ['created_at', 'createdAt']),
          now,
        ),
        updatedAt: legacyStamp(
          legacyValue(row, ['updated_at', 'updatedAt']),
          now,
        ),
        rev: 0,
      })
    }
  }

  return { notes, notebooks, tables, scanned: notes.length }
}

/* -------------------------------- weather -------------------------------- */

const WEATHER_TIMEOUT_MS = 8_000
const WEATHER_TZ = /^[A-Za-z0-9_+\-/]{1,64}$/

function weatherNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function weatherList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * The browser never calls Open-Meteo directly: the Worker proxy keeps the
 * request same-origin (so the app's CSP stays strict) and turns the long
 * Open-Meteo response into the small, stable shape the HUD needs.
 */
async function loadWeatherForecast(
  lat: number,
  lon: number,
  tz: string,
): Promise<WeatherForecast | null> {
  const upstream = new URL('https://api.open-meteo.com/v1/forecast')
  upstream.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current:
      'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,pressure_msl,wind_speed_10m,wind_gusts_10m',
    hourly: 'temperature_2m,weather_code,precipitation_probability',
    daily:
      'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,uv_index_max,sunrise,sunset',
    timezone: tz,
    forecast_days: '7',
    forecast_hours: '24',
    wind_speed_unit: 'kmh',
  }).toString()

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), WEATHER_TIMEOUT_MS)
  try {
    const response = await fetch(upstream, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) return null
    const json = (await response.json()) as {
      current?: Record<string, unknown>
      hourly?: Record<string, unknown>
      daily?: Record<string, unknown>
    }
    const current = json.current
    const daily = json.daily ?? {}
    const hourly = json.hourly ?? {}
    const temperature = weatherNumber(current?.temperature_2m)
    if (!current || temperature === null) return null

    const dayTimes = weatherList(daily.time)
    const dayCodes = weatherList(daily.weather_code)
    const dayMax = weatherList(daily.temperature_2m_max)
    const dayMin = weatherList(daily.temperature_2m_min)
    const dayRain = weatherList(daily.precipitation_probability_max)
    const dayRainSum = weatherList(daily.precipitation_sum)
    const dayWind = weatherList(daily.wind_speed_10m_max)
    const dayUv = weatherList(daily.uv_index_max)
    const daySunrise = weatherList(daily.sunrise)
    const daySunset = weatherList(daily.sunset)

    const days: WeatherDay[] = []
    for (let index = 0; index < dayTimes.length; index += 1) {
      const date = dayTimes[index]
      const max = weatherNumber(dayMax[index])
      const min = weatherNumber(dayMin[index])
      if (typeof date !== 'string' || max === null || min === null) continue
      const sunrise = daySunrise[index]
      const sunset = daySunset[index]
      days.push({
        date,
        weatherCode: weatherNumber(dayCodes[index]) ?? 0,
        max,
        min,
        precipitationProbability: weatherNumber(dayRain[index]),
        precipitationSum: weatherNumber(dayRainSum[index]),
        windSpeedMax: weatherNumber(dayWind[index]),
        uvIndexMax: weatherNumber(dayUv[index]),
        sunrise: typeof sunrise === 'string' ? sunrise : null,
        sunset: typeof sunset === 'string' ? sunset : null,
      })
    }
    if (days.length === 0) return null

    const hourTimes = weatherList(hourly.time)
    const hourTemps = weatherList(hourly.temperature_2m)
    const hourCodes = weatherList(hourly.weather_code)
    const hourRain = weatherList(hourly.precipitation_probability)
    const hours: WeatherHour[] = []
    for (let index = 0; index < hourTimes.length; index += 1) {
      const time = hourTimes[index]
      const temp = weatherNumber(hourTemps[index])
      if (typeof time !== 'string' || temp === null) continue
      hours.push({
        time,
        temperature: temp,
        weatherCode: weatherNumber(hourCodes[index]) ?? 0,
        precipitationProbability: weatherNumber(hourRain[index]),
      })
    }

    const currentWeather: WeatherCurrent = {
      time: typeof current.time === 'string' ? current.time : '',
      temperature,
      apparentTemperature:
        weatherNumber(current.apparent_temperature) ?? temperature,
      humidity: weatherNumber(current.relative_humidity_2m) ?? 0,
      precipitation: weatherNumber(current.precipitation) ?? 0,
      weatherCode: weatherNumber(current.weather_code) ?? 0,
      windSpeed: weatherNumber(current.wind_speed_10m) ?? 0,
      windGust: weatherNumber(current.wind_gusts_10m) ?? 0,
      pressure: weatherNumber(current.pressure_msl) ?? 0,
      isDay: weatherNumber(current.is_day) !== 0,
    }

    return { current: currentWeather, daily: days, hourly: hours, updatedAt: Date.now() }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The browser talks to Supabase directly for notes, preferences and files.
 * The Worker hands out the public runtime configuration and keeps the old
 * `/api/files/<id>` embeds working: every request is answered with a short
 * lived signed URL, so the bucket itself stays private.
 */
export function createApp() {
  const app = new Hono<{ Bindings: Env }>()

  app.get('/api/config', (c) => {
    const url = baseUrl(c.env)
    const key = (c.env.SUPABASE_PUBLISHABLE_KEY ?? '').trim()
    if (!url || !key)
      return c.json(
        {
          error:
            'Sunucu yapılandırması eksik: SUPABASE_URL ve SUPABASE_PUBLISHABLE_KEY eklenmeli.',
        },
        503,
      )
    return c.json({ url, key }, 200, {
      'Cache-Control': 'public, max-age=300',
    })
  })

  /** Public, key-free weather proxy for the HUD's city. */
  app.get('/api/weather', async (c) => {
    const lat = Number(c.req.query('lat'))
    const lon = Number(c.req.query('lon'))
    const tz = (c.req.query('tz') ?? 'auto').trim()
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180 ||
      !WEATHER_TZ.test(tz)
    )
      return c.json({ error: 'Konum veya saat dilimi geçersiz.' }, 400)

    const forecast = await loadWeatherForecast(lat, lon, tz)
    if (!forecast)
      return c.json({ error: 'Hava durumu şu anda alınamadı.' }, 502)
    return c.json(forecast, 200, {
      'Cache-Control': 'public, max-age=600, stale-while-revalidate=1800',
    })
  })

  app.get('/api/calendar/link', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const token = await calendarToken(c.env, session.userId)
    if (!token)
      return c.json(
        {
          error:
            'Takvim bağlantısı için sunucuda SUPABASE_SECRET_KEY tanımlı olmalı.',
        },
        503,
      )
    const origin = new URL(c.req.url).origin
    const url = `${origin}/api/calendar/${token}.ics`
    return c.json(
      { url, webcalUrl: url.replace(/^https:/, 'webcal:') },
      200,
      { 'Cache-Control': 'no-store' },
    )
  })

  /**
   * Public-but-signed feed: phone calendar apps cannot carry a Supabase
   * session, so the HMAC token is the whole authorization for this route.
   */
  app.get('/api/calendar/:token', async (c) => {
    const raw = c.req.param('token')
    if (!raw.endsWith('.ics'))
      return c.text('Takvim bağlantısı geçersiz.', 404)
    const userId = await verifyCalendarToken(c.env, raw.slice(0, -4))
    if (!userId) return c.text('Takvim bağlantısı geçersiz.', 404)
    const feed = await buildCalendarFeed(
      c.env,
      userId,
      new URL(c.req.url).origin,
    )
    if (!feed) return c.text('Takvim akışı hazırlanamadı.', 503)
    const download = c.req.query('download') === '1'
    return c.body(feed, 200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="jarvis-gorevler.ics"`,
      'Cache-Control': 'private, max-age=300',
      'X-Robots-Tag': 'noindex',
    })
  })

  app.get('/api/agenda', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const payload = await loadAgenda(
      c.env,
      session.userId,
      c.req.query('day'),
      c.req.query('tz'),
      c.req.query('refresh') === '1',
    )
    return c.json(payload, 200, { 'Cache-Control': 'no-store' })
  })

  /** Stores a Google/Outlook ICS URL; the response only names the provider. */
  app.post('/api/agenda/feed', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'İstek kaynağı doğrulanamadı.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const body = (await c.req.json().catch(() => null)) as {
      url?: unknown
    } | null
    const raw = typeof body?.url === 'string' ? body.url.trim() : ''
    const checked = await validateAgendaFeed(raw)
    if (!checked.ok) return c.json({ error: checked.error }, 400)
    const saved = await saveAgendaFeed(c.env, session.userId, {
      url: checked.url.toString(),
      updatedAt: Date.now(),
    })
    if (!saved.ok) return c.json({ error: saved.error }, 503)
    return c.json(
      { configured: true, source: checked.source },
      200,
      { 'Cache-Control': 'no-store' },
    )
  })

  app.delete('/api/agenda/feed', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'İstek kaynağı doğrulanamadı.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const removed = await deleteAgendaFeed(c.env, session.userId)
    if (!removed.ok) return c.json({ error: removed.error }, 503)
    return c.body(null, 204, { 'Cache-Control': 'no-store' })
  })

  /**
   * Mirrors the Supabase access token into an HttpOnly cookie. Note bodies
   * store plain `/api/files/<id>` links, and an <img> cannot send a bearer
   * header; the cookie is what keeps those old links working.
   */
  app.post('/api/session', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'İstek kaynağı doğrulanamadı.' }, 403)
    const token = bearerToken(c.req.raw)
    const session = await aiSession(c.env, token)
    if (!session.ok) return c.json({ error: session.error }, session.status)
    return new Response(null, {
      status: 204,
      headers: {
        'Set-Cookie': sessionCookie(token),
        'Cache-Control': 'no-store',
      },
    })
  })

  app.delete('/api/session', (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'İstek kaynağı doğrulanamadı.' }, 403)
    return new Response(null, {
      status: 204,
      headers: {
        'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        'Cache-Control': 'no-store',
      },
    })
  })

  app.get('/api/files/:id', async (c) => {
    const id = c.req.param('id')
    if (!ID_PATTERN.test(id))
      return c.json({ error: 'Geçersiz ek kimliği.' }, 400)
    // The browser sends the cookie; tools and tests may use the header.
    const token = cookieToken(c.req.raw) || bearerToken(c.req.raw)
    const session = await aiSession(c.env, token)
    if (!session.ok) return c.json({ error: session.error }, session.status)
    if (!(c.env.SUPABASE_SECRET_KEY ?? '').trim())
      return c.json(
        { error: 'Ek adresi oluşturulamadı. SUPABASE_SECRET_KEY tanımlı mı?' },
        503,
      )
    // The service key bypasses RLS, so ownership is checked here as well.
    const lookup = await lookupAttachment(c.env, session.userId, id)
    if (!lookup.ok)
      return c.json(
        { error: 'Ek deposuna ulaşılamadı; biraz sonra tekrar dene.' },
        503,
      )
    if (!lookup.meta) return c.json({ error: 'Ek bulunamadı.' }, 404)
    const url = await signAttachment(c.env, id)
    if (!url)
      return c.json(
        { error: 'Ek adresi oluşturulamadı. SUPABASE_SECRET_KEY tanımlı mı?' },
        503,
      )
    return new Response(null, {
      status: 302,
      headers: { Location: url, 'Cache-Control': 'private, no-store' },
    })
  })

  /**
   * One-time recovery of the pre-Supabase D1 database. It is still bound to
   * the environment but no longer written; a signed-in owner can pull the old
   * notes into the live account from Settings.
   */
  app.get('/api/legacy/export', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const db = c.env.DB
    if (!db)
      return c.json({ error: 'Eski veri tabanı bu ortama bağlı değil.' }, 404)
    try {
      return c.json(await readLegacy(db), 200, {
        'Cache-Control': 'private, no-store',
      })
    } catch (error) {
      console.error('legacy-export', error)
      return c.json({ error: 'Eski notlar okunamadı.' }, 500)
    }
  })

  /**
   * The editor's AI pass. The key lives here, so the browser only ever calls
   * its own origin; nothing is stored, the note is returned to the client. A
   * signed out visitor is refused before Gemini is billed.
   */
  app.post('/api/ai/edit', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json(
        {
          error:
            'AI editörü yalnızca uygulamanın kendi sayfalarından çalışır.',
        },
        403,
      )

    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)

    const retryAfter = aiRateLimited(session.userId)
    if (retryAfter)
      return c.json(
        {
          error: `Çok sık AI isteği gönderildi. ${retryAfter} saniye sonra tekrar dene.`,
        },
        429,
        { 'Retry-After': String(retryAfter) },
      )

    const body = (await c.req.json().catch(() => null)) as {
      text?: unknown
      action?: unknown
      provider?: unknown
    } | null
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    const action = typeof body?.action === 'string' ? body.action : ''
    const instruction = AI_INSTRUCTIONS[action]
    if (!instruction) return c.json({ error: 'Geçersiz AI işlemi.' }, 400)
    if (!text) return c.json({ error: 'Düzenlenecek metin yok.' }, 400)
    if (text.length > AI_MAX_CHARS)
      return c.json(
        {
          error: `Not çok uzun (${text.length} karakter). AI editörü en fazla ${AI_MAX_CHARS} karakteri düzenler.`,
        },
        413,
      )

    const provider =
      body?.provider === 'gemini' || body?.provider === 'groq'
        ? body.provider
        : 'auto'
    const geminiKey = (c.env.GEMINI_API_KEY ?? '').trim()
    const groqKey = (c.env.GROQ_API_KEY ?? '').trim()
    if (provider === 'gemini' && !geminiKey)
      return c.json(
        {
          error:
            'Gemini seçildi ama GEMINI_API_KEY tanımlı değil. Secrets bölümüne ekleyin.',
        },
        503,
      )
    if (provider === 'groq' && !groqKey)
      return c.json(
        {
          error:
            'Groq seçildi ama GROQ_API_KEY tanımlı değil. Secrets bölümüne ekleyin.',
        },
        503,
      )
    if (!geminiKey && !groqKey)
      return c.json(
        {
          error:
            'AI editörü için GEMINI_API_KEY ya da GROQ_API_KEY tanımlı değil. Secrets bölümüne ekleyin.',
        },
        503,
      )

    const quota = await aiQuota(c.env, session.userId)
    if (!quota.ok) return quotaFailure(quota)
    const usedToday = quota.usedToday

    let failure = 'AI yanıt vermedi.'
    if (geminiKey && provider !== 'groq') {
      for (const model of aiModels(c.env)) {
        const attempt = await askGemini(geminiKey, model, instruction, text)
        if (attempt.ok)
          return c.json({ text: attempt.text, model, usedToday }, 200, {
            'Cache-Control': 'no-store',
          })
        failure = attempt.error
        // A dead key or a rejected prompt will not improve on the next
        // Gemini model; hand over to Groq instead.
        if (!attempt.tryNext) break
      }
    }
    if (groqKey && provider !== 'gemini') {
      for (const model of groqModels(c.env)) {
        const attempt = await askGroq(groqKey, model, instruction, text)
        if (attempt.ok)
          return c.json(
            { text: attempt.text, model: `groq:${model}`, usedToday },
            200,
            { 'Cache-Control': 'no-store' },
          )
        failure = attempt.error
        if (!attempt.tryNext) break
      }
    }
    return c.json({ error: failure }, 502)
  })

  /** Groq Whisper transcription; the free tier covers normal voice notes. */
  app.post('/api/ai/transcribe', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten ses gönderilemez.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const key = (c.env.GROQ_API_KEY ?? '').trim()
    if (!key) return c.json({ error: 'Sesle yazmak için GROQ_API_KEY gerekli.' }, 503)

    const retryAfter = aiRateLimited(session.userId)
    if (retryAfter)
      return c.json(
        { error: `Çok sık istek gönderildi. ${retryAfter} saniye sonra tekrar dene.` },
        429,
        { 'Retry-After': String(retryAfter) },
      )

    // Reject an oversized upload before multipart parsing materializes it.
    if (Number(c.req.header('content-length') ?? 0) > 21 * 1024 * 1024)
      return c.json({ error: 'Ses kaydı çok büyük (20 MB).' }, 413)

    const form = await c.req.formData().catch(() => null)
    const audio = form?.get('audio')
    if (!(audio instanceof Blob))
      return c.json({ error: 'Ses kaydı bulunamadı.' }, 400)
    if (audio.size < 1000)
      return c.json({ error: 'Kayıt çok kısa; biraz daha konuş.' }, 400)
    if (audio.size > 20 * 1024 * 1024)
      return c.json({ error: 'Ses kaydı çok büyük (20 MB).' }, 413)

    const quota = await aiQuota(c.env, session.userId)
    if (!quota.ok) return quotaFailure(quota)
    const usedToday = quota.usedToday

    const name =
      typeof (audio as File).name === 'string' && (audio as File).name
        ? (audio as File).name
        : 'kayit.webm'
    const groqForm = new FormData()
    groqForm.append('file', audio, name)
    groqForm.append('model', 'whisper-large-v3-turbo')
    groqForm.append('language', 'tr')
    groqForm.append('response_format', 'json')
    groqForm.append('temperature', '0')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 60_000)
    try {
      const response = await fetch(
        'https://api.groq.com/openai/v1/audio/transcriptions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}` },
          body: groqForm,
          signal: controller.signal,
        },
      )
      const payload = (await response.json().catch(() => null)) as {
        text?: string
        error?: { message?: string }
      } | null
      if (!response.ok)
        return c.json(
          {
            error:
              response.status === 429
                ? 'Ses kotası doldu; biraz sonra tekrar dene.'
                : (payload?.error?.message ?? 'Ses yazıya çevrilemedi.'),
          },
          502,
        )
      const text = (payload?.text ?? '').trim()
      if (!text)
        return c.json({ error: 'Konuşma algılanamadı; tekrar dene.' }, 422)
      return c.json(
        { text, model: 'whisper-large-v3-turbo', usedToday },
        200,
        { 'Cache-Control': 'no-store' },
      )
    } catch {
      return c.json({ error: 'Ses yazıya çevrilemedi; bağlantıyı kontrol et.' }, 504)
    } finally {
      clearTimeout(timer)
    }
  })

  /** Extracts searchable text from an image or PDF attachment. */
  app.post('/api/ai/ocr', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten OCR çağrılamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const key = (c.env.GEMINI_API_KEY ?? '').trim()
    if (!key)
      return c.json({ error: 'OCR için GEMINI_API_KEY gerekli.' }, 503)

    const retryAfter = aiRateLimited(session.userId)
    if (retryAfter)
      return c.json(
        { error: `Çok sık istek gönderildi. ${retryAfter} saniye sonra tekrar dene.` },
        429,
        { 'Retry-After': String(retryAfter) },
      )

    const body = (await c.req.json().catch(() => null)) as {
      attachmentId?: unknown
    } | null
    const id = typeof body?.attachmentId === 'string' ? body.attachmentId : ''
    if (!ID_PATTERN.test(id))
      return c.json({ error: 'Geçersiz ek kimliği.' }, 400)

    const meta = await attachmentMeta(c.env, session.userId, id)
    if (!meta) return c.json({ error: 'Ek bulunamadı.' }, 404)
    if (!/^(image\/|application\/pdf$)/.test(meta.mime))
      return c.json({ error: 'Yalnızca görsel ve PDF ekleri okunabilir.' }, 400)

    const quota = await aiQuota(c.env, session.userId)
    if (!quota.ok) return quotaFailure(quota)
    const usedToday = quota.usedToday

    const signedUrl = await signAttachment(c.env, id)
    if (!signedUrl)
      return c.json({ error: 'Ek dosyasına ulaşılamadı.' }, 503)
    const file = await fetch(signedUrl)
    if (!file.ok) return c.json({ error: 'Ek dosyası indirilemedi.' }, 502)
    const buffer = await file.arrayBuffer()
    if (buffer.byteLength > 12 * 1024 * 1024)
      return c.json({ error: 'Ek OCR için çok büyük (12 MB).' }, 413)

    const result = await ocrAttachment(
      c.env,
      key,
      meta.mime,
      toBase64(buffer),
    )
    if (!result.ok) return c.json({ error: result.error }, 502)
    return c.json(
      { text: result.text, name: meta.name, model: result.model, usedToday },
      200,
      { 'Cache-Control': 'no-store' },
    )
  })

  /** Semantic question answering over the account's own notes. */
  app.post('/api/ai/ask', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten not sorulamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)

    const retryAfter = aiRateLimited(session.userId)
    if (retryAfter)
      return c.json(
        {
          error: `Çok sık AI isteği gönderildi. ${retryAfter} saniye sonra tekrar dene.`,
        },
        429,
        { 'Retry-After': String(retryAfter) },
      )

    const body = (await c.req.json().catch(() => null)) as {
      question?: unknown
    } | null
    const question =
      typeof body?.question === 'string' ? body.question.trim() : ''
    if (!question) return c.json({ error: 'Bir soru yaz.' }, 400)
    if (question.length > 500)
      return c.json({ error: 'Soru en fazla 500 karakter olabilir.' }, 413)

    const key = (c.env.GEMINI_API_KEY ?? '').trim()
    if (!key)
      return c.json(
        {
          error:
            'Notlarımda sor için GEMINI_API_KEY gerekli; anahtar yoksa anlamsal arama çalışmaz.',
        },
        503,
      )

    const quota = await aiQuota(c.env, session.userId)
    if (!quota.ok) return quotaFailure(quota)
    const usedToday = quota.usedToday

    let notes: NoteDoc[]
    try {
      notes = await fetchSemanticNotes(
        c.env,
        session.userId,
        bearerToken(c.req.raw),
      )
    } catch (cause) {
      return c.json(
        {
          error:
            cause instanceof Error ? cause.message : 'Notlar okunamadı.',
        },
        502,
      )
    }
    if (!notes.length)
      return c.json({
        answer: 'Bu hesapta henüz aranacak not yok.',
        sources: [],
        usedToday,
        indexed: 0,
        total: 0,
      })

    let queryVector: number[]
    try {
      ;[queryVector] = await embedTexts(key, [question], 'RETRIEVAL_QUERY')
    } catch (cause) {
      return c.json(
        {
          error:
            cause instanceof Error ? cause.message : 'Soru vektöre çevrilemedi.',
        },
        502,
      )
    }

    let indexed = 0
    try {
      const result = await indexNotes(c.env, key, session.userId, notes)
      indexed = result.indexed
    } catch (cause) {
      return c.json(
        {
          error:
            cause instanceof Error ? cause.message : 'Notlar indekslenemedi.',
        },
        502,
      )
    }

    const hits = rankNotes(
      queryVector,
      await loadVectors(c.env, session.userId),
      notes,
      6,
    )
    if (!hits.length)
      return c.json({
        answer: 'Notlarında bu soruyla ilgili bir şey bulamadım.',
        sources: [],
        usedToday,
        indexed,
        total: notes.length,
      })

    const context = buildContext(hits)
    const instruction =
      'Aşağıdaki not alıntılarına dayanarak kullanıcının sorusunu cevapla. Kaynak numaralarını cümle sonunda [1] gibi göster. Alıntılarda olmayan bir şey sormuyorsa açıkça söyle.'
    const prompt = `SORU: ${question}\n\nNOTLAR:\n${context}`

    let failure = 'AI yanıt vermedi.'
    let model = ''
    for (const candidate of aiModels(c.env)) {
      const attempt = await askGemini(
        key,
        candidate,
        instruction,
        prompt,
        AI_ASK_SYSTEM,
      )
      if (attempt.ok) {
        model = candidate
        return c.json(
          {
            answer: attempt.text,
            model,
            usedToday,
            indexed,
            total: notes.length,
            sources: hits.map((hit) => ({
              id: hit.note.id,
              title: hit.note.title,
              updatedAt: hit.note.updated_at,
              score: Number(hit.score.toFixed(3)),
            })),
          },
          200,
          { 'Cache-Control': 'no-store' },
        )
      }
      failure = attempt.error
      if (!attempt.tryNext) break
    }

    const groqKey = (c.env.GROQ_API_KEY ?? '').trim()
    if (groqKey) {
      for (const candidate of groqModels(c.env)) {
        const attempt = await askGroq(
          groqKey,
          candidate,
          instruction,
          prompt,
          AI_ASK_SYSTEM,
        )
        if (attempt.ok)
          return c.json(
            {
              answer: attempt.text,
              model: `groq:${candidate}`,
              usedToday,
              indexed,
              total: notes.length,
              sources: hits.map((hit) => ({
                id: hit.note.id,
                title: hit.note.title,
                updatedAt: hit.note.updated_at,
                score: Number(hit.score.toFixed(3)),
              })),
            },
            200,
            { 'Cache-Control': 'no-store' },
          )
        failure = attempt.error
        if (!attempt.tryNext) break
      }
    }
    return c.json({ error: failure }, 502)
  })

  /* ------------------------- encrypted local vault ------------------------- */

  let vaultReady: Promise<void> | null = null
  const ensureVault = (env: Env) => {
    if (!env.DB) return Promise.resolve()
    if (!vaultReady)
      vaultReady = env.DB.prepare(
        'create table if not exists vault_meta (owner_sub text primary key, salt text not null, check_blob text not null)',
      )
        .run()
        .then(() =>
          env.DB!.prepare(
            'create table if not exists vault_notes (owner_sub text not null, id text not null, blob text not null, updated_at integer not null, primary key (owner_sub, id))',
          ).run(),
        )
        .then(() => undefined)
        .catch(() => {
          vaultReady = null
        })
    return vaultReady
  }

  /**
   * Free-form Jarvis chat for the HUD. The client sends its small context
   * (weather, agenda, device) and the last messages; Gemini or Groq answers.
   * The same per-minute and daily guards as the editor apply.
   */
  app.post('/api/ai/chat', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json(
        { error: 'AI sohbeti yalnızca uygulamanın kendi sayfalarından çalışır.' },
        403,
      )
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)

    const retryAfter = aiRateLimited(session.userId)
    if (retryAfter)
      return c.json(
        {
          error: `Çok sık AI isteği gönderildi. ${retryAfter} saniye sonra tekrar dene.`,
        },
        429,
        { 'Retry-After': String(retryAfter) },
      )

    const body = (await c.req.json().catch(() => null)) as {
      message?: unknown
      context?: unknown
      history?: unknown
    } | null
    const message =
      typeof body?.message === 'string' ? body.message.trim() : ''
    if (!message) return c.json({ error: 'Bir mesaj yaz.' }, 400)
    if (message.length > 600)
      return c.json({ error: 'Mesaj en fazla 600 karakter olabilir.' }, 413)
    const context =
      typeof body?.context === 'string'
        ? body.context.trim().slice(0, 4000)
        : ''

    const history: { role: 'user' | 'assistant'; text: string }[] = []
    if (Array.isArray(body?.history)) {
      for (const item of body.history.slice(-8)) {
        if (!item || typeof item !== 'object') continue
        const entry = item as { role?: unknown; text?: unknown }
        const text =
          typeof entry.text === 'string' ? entry.text.trim().slice(0, 1200) : ''
        if (!text) continue
        history.push({
          role: entry.role === 'assistant' ? 'assistant' : 'user',
          text,
        })
      }
    }

    const geminiKey = (c.env.GEMINI_API_KEY ?? '').trim()
    const groqKey = (c.env.GROQ_API_KEY ?? '').trim()
    if (!geminiKey && !groqKey)
      return c.json(
        {
          error:
            'Jarvis sohbeti için GEMINI_API_KEY ya da GROQ_API_KEY tanımlı değil. Secrets bölümüne ekleyin.',
        },
        503,
      )

    const quota = await aiQuota(c.env, session.userId)
    if (!quota.ok) return quotaFailure(quota)
    const usedToday = quota.usedToday

    const prompt = [
      context ? `BAĞLAM:\n${context}` : '',
      history.length
        ? `SOHBET:\n${history
            .map(
              (entry) =>
                `${entry.role === 'assistant' ? 'Jarvis' : 'Kullanıcı'}: ${entry.text}`,
            )
            .join('\n')}`
        : '',
      `SORU:\n${message}`,
    ]
      .filter(Boolean)
      .join('\n\n')

    let failure = 'AI yanıt vermedi.'
    if (geminiKey) {
      for (const model of aiModels(c.env)) {
        const attempt = await askGemini(
          geminiKey,
          model,
          AI_CHAT_INSTRUCTION,
          prompt,
          AI_CHAT_SYSTEM,
          'BAĞLAM',
        )
        if (attempt.ok)
          return c.json(
            { answer: attempt.text, model, usedToday },
            200,
            { 'Cache-Control': 'no-store' },
          )
        failure = attempt.error
        if (!attempt.tryNext) break
      }
    }
    if (groqKey) {
      for (const model of groqModels(c.env)) {
        const attempt = await askGroq(
          groqKey,
          model,
          AI_CHAT_INSTRUCTION,
          prompt,
          AI_CHAT_SYSTEM,
          'BAĞLAM',
        )
        if (attempt.ok)
          return c.json(
            { answer: attempt.text, model: `groq:${model}`, usedToday },
            200,
            { 'Cache-Control': 'no-store' },
          )
        failure = attempt.error
        if (!attempt.tryNext) break
      }
    }
    return c.json({ error: failure }, 502)
  })

  app.get('/api/vault', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    if (!c.env.DB) return c.json({ salt: null, check: null, notes: [] })
    try {
      await ensureVault(c.env)
      const meta = await c.env.DB.prepare(
        'select salt, check_blob from vault_meta where owner_sub = ?',
      )
        .bind(session.userId)
        .first<{ salt: string; check_blob: string }>()
      const rows = await c.env.DB.prepare(
        'select id, blob, updated_at from vault_notes where owner_sub = ? order by updated_at desc',
      )
        .bind(session.userId)
        .all<{ id: string; blob: string; updated_at: number }>()
      return c.json(
        {
          salt: meta?.salt ?? null,
          check: meta?.check_blob ?? null,
          notes: (rows.results ?? []).map((row) => ({
            id: row.id,
            blob: row.blob,
            updatedAt: row.updated_at,
          })),
        },
        200,
        { 'Cache-Control': 'no-store' },
      )
    } catch {
      return c.json({ error: 'Kasa okunamadı.' }, 500)
    }
  })

  app.put('/api/vault/setup', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten kasa kurulamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const body = (await c.req.json().catch(() => null)) as {
      salt?: unknown
      check?: unknown
    } | null
    const salt = typeof body?.salt === 'string' ? body.salt : ''
    const check = typeof body?.check === 'string' ? body.check : ''
    if (salt.length < 16 || salt.length > 200 || check.length < 16 || check.length > 4000)
      return c.json({ error: 'Kasa anahtarı geçersiz.' }, 400)
    try {
      await ensureVault(c.env)
      await c.env.DB!.prepare(
        'insert into vault_meta (owner_sub, salt, check_blob) values (?, ?, ?) on conflict(owner_sub) do nothing',
      )
        .bind(session.userId, salt, check)
        .run()
      return c.json({ ok: true })
    } catch {
      return c.json({ error: 'Kasa kurulamadı.' }, 500)
    }
  })

  app.put('/api/vault/notes/:id', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten kasa notu yazılamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const id = c.req.param('id')
    if (!ID_PATTERN.test(id)) return c.json({ error: 'Geçersiz not kimliği.' }, 400)
    const body = (await c.req.json().catch(() => null)) as {
      blob?: unknown
      updatedAt?: unknown
    } | null
    const blob = typeof body?.blob === 'string' ? body.blob : ''
    const updatedAt =
      typeof body?.updatedAt === 'number' && Number.isFinite(body.updatedAt)
        ? body.updatedAt
        : 0
    if (!blob || blob.length > 2_000_000 || !updatedAt)
      return c.json({ error: 'Kasa notu geçersiz.' }, 400)
    try {
      await ensureVault(c.env)
      await c.env.DB!.prepare(
        'insert into vault_notes (owner_sub, id, blob, updated_at) values (?, ?, ?, ?) on conflict(owner_sub, id) do update set blob = excluded.blob, updated_at = excluded.updated_at',
      )
        .bind(session.userId, id, blob, updatedAt)
        .run()
      return c.json({ ok: true, updatedAt })
    } catch {
      return c.json({ error: 'Kasa notu kaydedilemedi.' }, 500)
    }
  })

  app.delete('/api/vault/notes/:id', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten kasa notu silinemez.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const id = c.req.param('id')
    if (!ID_PATTERN.test(id)) return c.json({ error: 'Geçersiz not kimliği.' }, 400)
    try {
      await ensureVault(c.env)
      await c.env.DB!.prepare(
        'delete from vault_notes where owner_sub = ? and id = ?',
      )
        .bind(session.userId, id)
        .run()
      return c.json({ ok: true })
    } catch {
      return c.json({ error: 'Kasa notu silinemedi.' }, 500)
    }
  })

  /** Settings uses this to disable a provider that has no key and show usage. */
  app.get('/api/ai/status', async (c) => {
    const site = c.req.header('sec-fetch-site')
    const origin = c.req.header('origin')
    if (site && site !== 'same-origin')
      return c.json({ error: 'Bu adresten AI durumu okunamaz.' }, 403)
    if (origin && !sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten AI durumu okunamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    let usedToday: number
    try {
      usedToday = await readAiUsage(c.env, session.userId)
    } catch {
      // Reporting 0 here would hide a broken counter and invite overuse.
      return c.json(
        {
          error:
            'AI kullanım sayacı okunamadı; D1 (DB) bağlantısını kontrol edin.',
        },
        503,
        { 'Cache-Control': 'no-store' },
      )
    }
    return c.json(
      {
        gemini: Boolean((c.env.GEMINI_API_KEY ?? '').trim()),
        groq: Boolean((c.env.GROQ_API_KEY ?? '').trim()),
        usedToday,
        dailyLimit: AI_DAILY_MAX,
      },
      200,
      { 'Cache-Control': 'no-store' },
    )
  })

  /* --------------------------- public share links -------------------------- */

  let shareReady: Promise<void> | null = null
  const ensureShares = (env: Env) => {
    const db = env.DB
    if (!db) return Promise.resolve()
    if (!shareReady)
      shareReady = db
        .prepare(
          'create table if not exists share_links (token text primary key, owner_sub text not null, note_id text not null, created_at integer not null, expires_at integer)',
        )
        .run()
        // Existing deployments created the table without this column. The
        // duplicate-column error on fresh installs is expected and harmless.
        .then(() =>
          db
            .prepare('alter table share_links add column expires_at integer')
            .run()
            .catch(() => undefined),
        )
        .then(() => undefined)
        .catch(() => {
          shareReady = null
        })
    return shareReady
  }

  /** Free market quotes; cached for a minute at the edge and in the isolate. */
  app.get('/api/markets', async (c) => {
    try {
      return c.json(await loadMarkets(), 200, {
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
      })
    } catch (cause) {
      return c.json(
        {
          error:
            cause instanceof Error ? cause.message : 'Piyasa verisi alınamadı.',
        },
        502,
      )
    }
  })

  /** Lira cross rates for the finance tab; same edge cache as the quotes. */
  app.get('/api/rates', async (c) => {
    try {
      return c.json(await loadRates(), 200, {
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
      })
    } catch (cause) {
      return c.json(
        {
          error:
            cause instanceof Error ? cause.message : 'Kur verisi alınamadı.',
        },
        502,
      )
    }
  })

  /** Server-side RSS/Atom fetch; a browser cannot read most feeds directly. */
  app.get('/api/feed', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    try {
      return c.json(await loadFeed(c.req.query('url') ?? ''), 200, {
        'Cache-Control': 'private, max-age=300',
      })
    } catch (cause) {
      return c.json(
        { error: cause instanceof Error ? cause.message : 'Akış okunamadı.' },
        502,
      )
    }
  })

  /** Lights and plugs from Home Assistant or, experimentally, Tapo Cloud. */
  app.get('/api/home', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    return c.json(await loadHome(c.env), 200, { 'Cache-Control': 'no-store' })
  })

  app.post('/api/home/toggle', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'İstek kaynağı doğrulanamadı.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const body = (await c.req.json().catch(() => null)) as {
      id?: unknown
      on?: unknown
    } | null
    const id = typeof body?.id === 'string' ? body.id.trim().slice(0, 120) : ''
    if (!id || typeof body?.on !== 'boolean')
      return c.json({ error: 'Cihaz ve durum gerekli.' }, 400)
    try {
      return c.json(await toggleHome(c.env, id, body.on), 200, {
        'Cache-Control': 'no-store',
      })
    } catch (cause) {
      return c.json(
        {
          error:
            cause instanceof Error ? cause.message : 'Cihaz değiştirilemedi.',
        },
        502,
      )
    }
  })

  app.post('/api/share', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten bağlantı oluşturulamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    if (!c.env.DB)
      return c.json({ error: 'Paylaşım için veritabanı gerekli.' }, 503)
    const body = (await c.req.json().catch(() => null)) as {
      noteId?: unknown
      expiresInDays?: unknown
    } | null
    const noteId = typeof body?.noteId === 'string' ? body.noteId : ''
    if (!ID_PATTERN.test(noteId))
      return c.json({ error: 'Geçersiz not kimliği.' }, 400)
    const requestedDays = body?.expiresInDays ?? 7
    if (
      typeof requestedDays !== 'number' ||
      !Number.isInteger(requestedDays) ||
      requestedDays < 1 ||
      requestedDays > 365
    )
      return c.json({ error: 'Bağlantı süresi 1–365 gün arasında olmalı.' }, 400)
    const expiresInDays = requestedDays

    const base = baseUrl(c.env)
    const secret = (c.env.SUPABASE_SECRET_KEY ?? '').trim()
    const owned = await fetch(
      `${base}/rest/v1/notes?${new URLSearchParams({
        select: 'id',
        id: `eq.${noteId}`,
        owner_sub: `eq.${session.userId}`,
        deleted: 'eq.false',
        limit: '1',
      }).toString()}`,
      { headers: { apikey: secret, Authorization: `Bearer ${secret}` } },
    ).catch(() => null)
    const rows = owned?.ok
      ? ((await owned.json().catch(() => [])) as unknown[])
      : []
    if (!Array.isArray(rows) || rows.length === 0)
      return c.json({ error: 'Not bulunamadı.' }, 404)

    try {
      await ensureShares(c.env)
      const token = crypto.randomUUID().replace(/-/g, '')
      const createdAt = Date.now()
      const expiresAt = createdAt + expiresInDays * 86_400_000
      await c.env.DB.prepare(
        'insert into share_links (token, owner_sub, note_id, created_at, expires_at) values (?, ?, ?, ?, ?)',
      )
        .bind(token, session.userId, noteId, createdAt, expiresAt)
        .run()
      return c.json(
        {
          url: `${new URL(c.req.url).origin}/s/${token}`,
          token,
          createdAt,
          expiresAt,
        },
        200,
        { 'Cache-Control': 'no-store' },
      )
    } catch {
      return c.json({ error: 'Paylaşım bağlantısı oluşturulamadı.' }, 500)
    }
  })

  /** Lists the account's links for one note so each can be revoked alone. */
  app.get('/api/share', async (c) => {
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const noteId = c.req.query('noteId') ?? ''
    if (!ID_PATTERN.test(noteId))
      return c.json({ error: 'Geçersiz not kimliği.' }, 400)
    if (!c.env.DB) return c.json({ links: [] })
    try {
      await ensureShares(c.env)
      const result = await c.env.DB.prepare(
        'select token, note_id, created_at, expires_at from share_links where owner_sub = ? and note_id = ? order by created_at desc',
      )
        .bind(session.userId, noteId)
        .all<{
          token: string
          note_id: string
          created_at: number
          expires_at: number | null
        }>()
      const origin = new URL(c.req.url).origin
      return c.json(
        {
          links: (result.results ?? []).map((row) => ({
            token: row.token,
            url: `${origin}/s/${row.token}`,
            createdAt: row.created_at,
            expiresAt: row.expires_at ?? null,
          })),
        },
        200,
        { 'Cache-Control': 'no-store' },
      )
    } catch {
      return c.json({ error: 'Paylaşım bağlantıları okunamadı.' }, 500)
    }
  })

  /** Revokes one token; other links for the same note stay live. */
  app.delete('/api/share/:token', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten paylaşım kaldırılamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const token = c.req.param('token')
    if (!ID_PATTERN.test(token))
      return c.json({ error: 'Geçersiz bağlantı.' }, 400)
    try {
      await ensureShares(c.env)
      await c.env.DB!.prepare(
        'delete from share_links where owner_sub = ? and token = ?',
      )
        .bind(session.userId, token)
        .run()
      return c.json({ ok: true })
    } catch {
      return c.json({ error: 'Paylaşım bağlantısı kaldırılamadı.' }, 500)
    }
  })

  app.delete('/api/share/note/:noteId', async (c) => {
    if (!sameOriginRequest(c.req.raw))
      return c.json({ error: 'Bu adresten paylaşım kaldırılamaz.' }, 403)
    const session = await aiSession(c.env, bearerToken(c.req.raw))
    if (!session.ok) return c.json({ error: session.error }, session.status)
    const noteId = c.req.param('noteId')
    if (!ID_PATTERN.test(noteId))
      return c.json({ error: 'Geçersiz not kimliği.' }, 400)
    try {
      await ensureShares(c.env)
      await c.env.DB!.prepare(
        'delete from share_links where owner_sub = ? and note_id = ?',
      )
        .bind(session.userId, noteId)
        .run()
      return c.json({ ok: true })
    } catch {
      return c.json({ error: 'Paylaşım kaldırılamadı.' }, 500)
    }
  })

  app.get('/s/:token', async (c) => {
    const token = c.req.param('token')
    if (!ID_PATTERN.test(token)) return c.text('Bağlantı bulunamadı.', 404)
    if (!c.env.DB) return c.text('Bağlantı bulunamadı.', 404)
    try {
      await ensureShares(c.env)
      const row = await c.env.DB.prepare(
        'select note_id, expires_at from share_links where token = ?',
      )
        .bind(token)
        .first<{ note_id: string; expires_at: number | null }>()
      if (!row) return c.text('Bağlantı bulunamadı.', 404)
      if (row.expires_at != null && row.expires_at <= Date.now())
        return c.text('Bağlantı bulunamadı.', 404)
      const note = await fetchNoteForShare(c.env, row.note_id)
      if (!note) return c.text('Bu not artık paylaşılmıyor.', 404)
      const title = escapeHtml(note.title.trim() || 'Başlıksız not')
      const body = escapeHtml(notePlainText(note.body))
      const expiry = row.expires_at
        ? new Date(row.expires_at).toLocaleDateString('tr-TR', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : ''
      const expiryLine = expiry
        ? `<small class="expiry">Bu bağlantı ${expiry} tarihine kadar geçerli.</small>`
        : ''
      const date = note.updated_at
        ? new Date(note.updated_at).toLocaleDateString('tr-TR', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : ''
      return c.html(
        `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title} · Jarvis</title>
<style>
:root{color-scheme:light dark}body{margin:0;background:#f7f4ee;color:#26221d;font:16px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:680px;margin:0 auto;padding:48px 20px 72px}header{display:flex;align-items:center;gap:8px;margin-bottom:34px;color:#7a7165;font-size:13px}header b{color:#26221d}h1{font-size:clamp(26px,5vw,38px);line-height:1.2;margin:0 0 10px;letter-spacing:-.02em}small{color:#7a7165}pre{white-space:pre-wrap;word-wrap:break-word;font:inherit;margin:28px 0 0;padding-top:24px;border-top:1px solid #e2dbcf}footer{margin-top:40px;color:#7a7165;font-size:12px}.expiry{display:block;margin-top:4px}@media(prefers-color-scheme:dark){body{background:#191713;color:#eee7da}header b{color:#eee7da}small,header,footer{color:#a39a8c}pre{border-color:#332f28}}
</style>
</head>
<body><main>
<header><b>Mürekkep</b><span>· paylaşılan not</span></header>
<h1>${title}</h1>
<small>${date}</small>
${expiryLine}
<pre>${body}</pre>
<footer>Bu bağlantıyı yalnızca senin paylaştığın kişiler görebilir. Mürekkep ile oluşturuldu.</footer>
</main></body></html>`,
        200,
        {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        },
      )
    } catch {
      return c.text('Bağlantı yüklenemedi.', 500)
    }
  })

  app.get('/api/health', (c) => c.json({ ok: true }))

  // İstemci hata bildirimi (src/client/errors.ts). Kalıcı depolama bu
  // kurulumda bağlı değil; uç sessizce kabul edilir, 405 gürültüsü kalmaz.
  app.post('/api/errors', (c) => c.body(null, 204))

  // Everything else is the single page application: index.html and friends.
  app.all('*', async (c) => {
    const response = await c.env.ASSETS.fetch(c.req.raw)
    // Eski bir APK bağlantısı SPA sayfasına düşmesin: Android indirdiği HTML'i
    // paket sanıp "ayrıştırılamadı" der. Var olmayan dosya açık 404 dönsün.
    if (
      /\.apk$/i.test(new URL(c.req.url).pathname) &&
      (response.headers.get('content-type') ?? '').includes('text/html')
    )
      return c.text('Bu APK artık yayında değil.', 404)
    return response
  })

  return app
}
