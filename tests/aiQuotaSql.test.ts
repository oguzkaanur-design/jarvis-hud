import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  AI_DAILY_MAX,
  AI_QUOTA_SQL,
  AI_USAGE_TABLE_SQL,
  aiQuota,
  readAiUsage,
  utcDay,
} from '../src/worker/aiQuota'
import type { Env } from '../src/worker/auth'

/**
 * Route tests use FakeD1, which would keep enforcing the ceiling even if the
 * shipped SQL lost its WHERE clause. This runs the exact statement the Worker
 * sends against real SQLite, so the security boundary is tested where it ships.
 */
describe('AI quota SQL', () => {
  const day = '2026-12-04'

  const setup = () => {
    const db = new Database(':memory:')
    db.exec(AI_USAGE_TABLE_SQL)
    return db
  }

  const consume = (db: Database, user: string) =>
    db.prepare(AI_QUOTA_SQL).get(user, day, AI_DAILY_MAX) as {
      count: number
    } | null

  const countOf = (db: Database, user: string) =>
    (
      db
        .prepare('select count from ai_usage where owner_sub = ? and day = ?')
        .get(user, day) as { count: number } | null
    )?.count ?? 0

  test('the first request inserts the row with a count of one', () => {
    const db = setup()

    expect(consume(db, 'user-a')).toEqual({ count: 1 })
    expect(countOf(db, 'user-a')).toBe(1)
  })

  test('later requests increment the same row', () => {
    const db = setup()

    expect(consume(db, 'user-a')).toEqual({ count: 1 })
    expect(consume(db, 'user-a')).toEqual({ count: 2 })
    expect(countOf(db, 'user-a')).toBe(2)
  })

  test('the ceiling request is allowed, the next is refused and does not increment', () => {
    const db = setup()
    db.exec(
      `insert into ai_usage (owner_sub, day, count) values ('user-a', '${day}', ${AI_DAILY_MAX - 1})`,
    )

    expect(consume(db, 'user-a')).toEqual({ count: AI_DAILY_MAX })
    expect(consume(db, 'user-a')).toBeNull()
    expect(countOf(db, 'user-a')).toBe(AI_DAILY_MAX)

    // A repeated rejected request still leaves the counter untouched.
    expect(consume(db, 'user-a')).toBeNull()
    expect(countOf(db, 'user-a')).toBe(AI_DAILY_MAX)
  })

  test('accounts and days keep separate counters', () => {
    const db = setup()

    expect(consume(db, 'user-a')).toEqual({ count: 1 })
    expect(consume(db, 'user-b')).toEqual({ count: 1 })
    expect(consume(db, 'user-b')).toEqual({ count: 2 })

    const nextDay = db
      .prepare(AI_QUOTA_SQL)
      .get('user-a', '2026-12-05', AI_DAILY_MAX)
    expect(nextDay).toEqual({ count: 1 })

    expect(countOf(db, 'user-a')).toBe(1)
    expect(countOf(db, 'user-b')).toBe(2)
  })

  test('the service drives the shipped statement and read end to end', async () => {
    const sqlite = new Database(':memory:')
    const env = { DB: new SqliteD1(sqlite) as unknown as D1Database } as Env
    const user = 'service-user'

    expect(await aiQuota(env, user)).toEqual({ ok: true, usedToday: 1 })
    expect(await aiQuota(env, user)).toEqual({ ok: true, usedToday: 2 })

    sqlite
      .prepare('update ai_usage set count = ? where owner_sub = ? and day = ?')
      .run(AI_DAILY_MAX - 1, user, utcDay())

    expect(await aiQuota(env, user)).toEqual({
      ok: true,
      usedToday: AI_DAILY_MAX,
    })
    expect(await aiQuota(env, user)).toMatchObject({
      ok: false,
      status: 429,
      retryAfter: '3600',
    })
    expect(await readAiUsage(env, user)).toBe(AI_DAILY_MAX)
    expect(await readAiUsage(env, 'another-user')).toBe(0)
  })
})

/** The smallest D1-shaped adapter over real SQLite, for the service path. */
class SqliteD1 {
  constructor(private readonly db: Database) {}

  prepare(sql: string) {
    const bound = (args: unknown[]) => ({
      run: async () => {
        this.db.prepare(sql).run(...(args as never[]))
        return { success: true as const }
      },
      first: async <T>(): Promise<T | null> =>
        (this.db.prepare(sql).get(...(args as never[])) ?? null) as T | null,
      all: async <T>(): Promise<{ results: T[] }> => ({
        results: this.db.prepare(sql).all(...(args as never[])) as T[],
      }),
    })
    return { ...bound([]), bind: (...args: unknown[]) => bound(args) }
  }
}
