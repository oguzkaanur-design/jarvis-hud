/**
 * Small in-memory D1 stand-in for route tests. It implements only the SQL the
 * new vault/share/semantic routes use, including `create table if not exists`,
 * which lets tests prove the lazy schema setup actually happens.
 */

type Row = Record<string, unknown>
type Args = unknown[]

const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim()

class Statement {
  readonly db: FakeD1
  readonly sql: string
  args: Args = []

  constructor(db: FakeD1, sql: string) {
    this.db = db
    this.sql = normalize(sql)
  }

  bind(...args: Args): Statement {
    this.args = args
    return this
  }

  async first<T>(): Promise<T | null> {
    if (this.db.failNextFirst) {
      this.db.failNextFirst = false
      throw new Error('FakeD1 first() failure')
    }
    return this.db.first<T>(this.sql, this.args)
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.db.all<T>(this.sql, this.args) }
  }

  async run(): Promise<{ success: true }> {
    if (this.db.failNextRun) {
      this.db.failNextRun = false
      throw new Error('FakeD1 run() failure')
    }
    this.db.run(this.sql, this.args)
    return { success: true }
  }
}

export class FakeD1 {
  readonly tables = new Map<string, Row[]>()
  readonly created: string[] = []
  readonly altered: string[] = []
  /** One-shot failure injection for quota tests. */
  failNextFirst = false
  failNextRun = false

  prepare(sql: string): Statement {
    return new Statement(this, sql)
  }

  async batch(statements: Statement[]): Promise<{ success: true }[]> {
    return Promise.all(statements.map((statement) => statement.run()))
  }

  rows(table: string): Row[] {
    return this.tables.get(table) ?? []
  }

  first<T>(sql: string, args: Args): T | null {
    // The Worker's atomic daily quota: increment until the ceiling, then stop
    // and return no row so the caller rejects without moving the counter.
    if (sql.includes('insert into ai_usage') && sql.includes('returning count')) {
      const [owner, day, limit] = args
      const rows = this.tables.get('ai_usage') ?? []
      let row = rows.find(
        (item) => item.owner_sub === owner && item.day === day,
      )
      if (!row) {
        row = { owner_sub: owner, day, count: 1 }
        rows.push(row)
        this.tables.set('ai_usage', rows)
        return { count: 1 } as T
      }
      if (Number(row.count) >= Number(limit)) return null
      row.count = Number(row.count) + 1
      return { count: row.count } as T
    }
    if (sql.includes('from ai_usage where')) {
      const row = this.rows('ai_usage').find(
        (item) => item.owner_sub === args[0] && item.day === args[1],
      )
      return (row ? { count: row.count } : null) as T | null
    }
    if (sql.includes('from vault_meta where')) {
      return (this.rows('vault_meta').find((row) => row.owner_sub === args[0]) ??
        null) as T | null
    }
    if (sql.includes('from share_links where token')) {
      return (this.rows('share_links').find((row) => row.token === args[0]) ??
        null) as T | null
    }
    throw new Error(`FakeD1 first() does not understand: ${sql}`)
  }

  all<T>(sql: string, args: Args): T[] {
    if (sql.includes('from vault_notes where')) {
      return this.rows('vault_notes')
        .filter((row) => row.owner_sub === args[0])
        .sort((left, right) => Number(right.updated_at) - Number(left.updated_at)) as T[]
    }
    if (sql.includes('from note_vectors where')) {
      return this.rows('note_vectors').filter(
        (row) => row.owner_sub === args[0],
      ) as T[]
    }
    if (sql.includes('from share_links where')) {
      return this.rows('share_links')
        .filter(
          (row) => row.owner_sub === args[0] && row.note_id === args[1],
        )
        .sort(
          (left, right) => Number(right.created_at) - Number(left.created_at),
        ) as T[]
    }
    throw new Error(`FakeD1 all() does not understand: ${sql}`)
  }

  run(sql: string, args: Args): void {
    const table = /^create table if not exists (\w+)/.exec(sql)?.[1]
    if (table) {
      if (!this.tables.has(table)) this.tables.set(table, [])
      this.created.push(table)
      return
    }

    if (sql.startsWith('alter table share_links add column expires_at')) {
      this.altered.push('share_links.expires_at')
      for (const row of this.rows('share_links'))
        if (!('expires_at' in row)) row.expires_at = null
      return
    }

    if (sql.startsWith('insert into vault_meta')) {
      const [owner, salt, check] = args
      if (!this.rows('vault_meta').some((row) => row.owner_sub === owner))
        this.tables.get('vault_meta')!.push({
          owner_sub: owner,
          salt,
          check_blob: check,
        })
      return
    }

    if (sql.startsWith('insert into vault_notes')) {
      const [owner, id, blob, updatedAt] = args
      const existing = this.rows('vault_notes').find(
        (row) => row.owner_sub === owner && row.id === id,
      )
      if (existing) {
        existing.blob = blob
        existing.updated_at = updatedAt
      } else {
        this.tables.get('vault_notes')!.push({
          owner_sub: owner,
          id,
          blob,
          updated_at: updatedAt,
        })
      }
      return
    }

    if (sql.startsWith('delete from vault_notes')) {
      const [owner, id] = args
      this.tables.set(
        'vault_notes',
        this.rows('vault_notes').filter(
          (row) => !(row.owner_sub === owner && row.id === id),
        ),
      )
      return
    }

    if (sql.startsWith('insert into note_vectors')) {
      const [owner, noteId, updatedAt, vector] = args
      const existing = this.rows('note_vectors').find(
        (row) => row.owner_sub === owner && row.note_id === noteId,
      )
      if (existing) {
        existing.updated_at = updatedAt
        existing.vector = vector
      } else {
        this.tables.get('note_vectors')!.push({
          owner_sub: owner,
          note_id: noteId,
          updated_at: updatedAt,
          vector,
        })
      }
      return
    }

    if (sql.startsWith('insert into share_links')) {
      const [token, owner, noteId, createdAt, expiresAt] = args
      this.tables.get('share_links')!.push({
        token,
        owner_sub: owner,
        note_id: noteId,
        created_at: createdAt,
        expires_at: expiresAt,
      })
      return
    }

    if (sql.startsWith('delete from share_links')) {
      const [owner, target] = args
      const byToken = sql.includes('and token = ?')
      this.tables.set(
        'share_links',
        this.rows('share_links').filter((row) => {
          if (row.owner_sub !== owner) return true
          return byToken ? row.token !== target : row.note_id !== target
        }),
      )
      return
    }

    throw new Error(`FakeD1 run() does not understand: ${sql}`)
  }
}
