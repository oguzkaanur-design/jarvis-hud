import type { Env } from './auth'

/**
 * One account's daily AI allowance. The count lives in D1 because the Worker
 * has no shared memory between isolates; the per-minute Map limiter in app.ts is
 * only a first-line brake and never a security guarantee.
 */
export const AI_DAILY_MAX = 200

export const AI_USAGE_TABLE_SQL =
  'create table if not exists ai_usage (owner_sub text not null, day text not null, count integer not null default 0, primary key (owner_sub, day))'

/**
 * One statement both checks and increments. The DO UPDATE's WHERE stops the
 * update at the ceiling, so RETURNING yields no row when the quota is spent and
 * a rejected request never moves the counter. D1 executes a single statement
 * atomically, so concurrent requests cannot overshoot with a read-then-write.
 */
export const AI_QUOTA_SQL = `insert into ai_usage (owner_sub, day, count) values (?, ?, 1)
       on conflict (owner_sub, day) do update
         set count = ai_usage.count + 1
         where ai_usage.count < ?
       returning count`

export type QuotaDenied = {
  ok: false
  status: 429 | 503
  error: string
  retryAfter?: string
}

export type QuotaResult = { ok: true; usedToday: number } | QuotaDenied

const aiUsageReady = new WeakMap<D1Database, Promise<void>>()

export const utcDay = (): string => new Date().toISOString().slice(0, 10)

/** Created lazily so a deployment that never calls an AI route pays no write. */
export async function ensureAiUsage(env: Env): Promise<void> {
  const db = env.DB
  if (!db) throw new Error('D1 unavailable')
  const existing = aiUsageReady.get(db)
  if (existing) return existing
  const ready = db
    .prepare(AI_USAGE_TABLE_SQL)
    .run()
    .then(() => undefined)
  aiUsageReady.set(db, ready)
  try {
    await ready
  } catch (error) {
    // A failed setup must not be remembered as success.
    aiUsageReady.delete(db)
    throw error
  }
}

/** The real count for Settings; throws instead of pretending the day is unused. */
export async function readAiUsage(env: Env, userId: string): Promise<number> {
  if (!env.DB) throw new Error('D1 unavailable')
  await ensureAiUsage(env)
  const row = await env.DB.prepare(
    'select count from ai_usage where owner_sub = ? and day = ?',
  )
    .bind(userId, utcDay())
    .first<{ count: number }>()
  return Number(row?.count ?? 0)
}

/**
 * Authoritative daily quota. D1 is mandatory: a missing binding, a failed query
 * or a failed table setup refuses the request instead of treating the day as
 * unused, and the counter stops moving once the ceiling is reached.
 */
export async function aiQuota(env: Env, userId: string): Promise<QuotaResult> {
  if (!env.DB)
    return {
      ok: false,
      status: 503,
      error: 'AI kotası doğrulanamadı: D1 (DB) bağlantısı tanımlı değil.',
    }
  try {
    await ensureAiUsage(env)
    const row = await env.DB.prepare(AI_QUOTA_SQL)
      .bind(userId, utcDay(), AI_DAILY_MAX)
      .first<{ count: number }>()
    if (!row)
      return {
        ok: false,
        status: 429,
        error: `Bugünkü AI sınırı doldu (${AI_DAILY_MAX} istek). Yarın tekrar dene.`,
        retryAfter: '3600',
      }
    return { ok: true, usedToday: Number(row.count) }
  } catch {
    return {
      ok: false,
      status: 503,
      error:
        'AI kotası okunamadı; istek güvenli tarafta reddedildi. Biraz sonra tekrar dene.',
    }
  }
}
