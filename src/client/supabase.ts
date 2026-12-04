import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  PAGE_COLORS,
  PAGE_TEMPLATES,
  type AuthUser,
  type InkStroke,
  type Note,
  type NoteColor,
  type Notebook,
  type PageColor,
  type PageTemplate,
} from '../shared/types'

/** Where the browser stores the runtime configuration between reloads. */
const CONFIG_KEY = 'murekkep.supabase.v1'

export type SupabaseConfig = { url: string; key: string }

let pending: Promise<SupabaseClient> | null = null

/**
 * The publishable key is public by design; row level security is what keeps
 * one account's rows away from another. It is read from the Worker at runtime
 * so no credential has to be baked into the bundle.
 */
async function loadConfig(): Promise<SupabaseConfig> {
  try {
    const raw = window.sessionStorage.getItem(CONFIG_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SupabaseConfig>
      if (parsed.url && parsed.key) return { url: parsed.url, key: parsed.key }
    }
  } catch {
    // A missing cache simply means one extra request.
  }
  const response = await fetch('/api/config', {
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error('Sunucu yapılandırması okunamadı.')
  const config = (await response.json()) as Partial<SupabaseConfig>
  if (!config.url || !config.key)
    throw new Error('Supabase yapılandırması tanımlı değil.')
  try {
    window.sessionStorage.setItem(CONFIG_KEY, JSON.stringify(config))
  } catch {
    // Private mode; the in-memory client still works.
  }
  return { url: config.url, key: config.key }
}

/** One client per tab, created on first use. */
export function getSupabase(): Promise<SupabaseClient> {
  if (!pending) {
    pending = loadConfig().then((config) =>
      createClient(config.url, config.key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
        },
      }),
    )
    pending.catch(() => {
      pending = null
    })
  }
  return pending
}

/** The storage bucket holding attachments, one object per attachment id. */
export const STORAGE_BUCKET = 'murekkep-files'

/**
 * The bucket is private, so a file is addressed through the Worker: it answers
 * with a short lived signed URL. Notes already store this exact form.
 */
export const fileUrl = (id: string): string =>
  `/api/files/${encodeURIComponent(id)}`

/**
 * Mirrors the access token into the Worker's HttpOnly cookie. Old note bodies
 * embed `/api/files/<id>` in <img>/<a> tags, and those requests cannot carry an
 * Authorization header; the cookie is what authorizes them. A failure is
 * harmless: the next auth event retries and the previous cookie still works.
 */
export async function syncSessionCookie(token: string | null): Promise<void> {
  try {
    await fetch('/api/session', {
      method: token ? 'POST' : 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'same-origin',
    })
  } catch {
    // Offline; sign-in or the next token refresh will set it again.
  }
}

/* --------------------------------- rows --------------------------------- */

export type NoteRow = {
  id: string
  owner_sub: string
  title: string
  body: string
  tags: string[] | null
  folder: string
  color: string
  ink: InkStroke[] | null
  template: string
  page_color: string
  pinned: boolean
  archived: boolean
  deleted: boolean
  rev: number
  created_at: number
  updated_at: number
}

export type NotebookRow = {
  id: string
  owner_sub: string
  name: string
  deleted: boolean
  created_at: number
  updated_at: number
}

const NOTE_COLORS: NoteColor[] = [
  'none',
  'sand',
  'rose',
  'mint',
  'sky',
  'lilac',
  'lemon',
  'slate',
]

export const toNote = (row: NoteRow): Note => ({
  id: row.id,
  title: row.title,
  body: row.body,
  tags: Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === 'string') : [],
  folder: row.folder ?? '',
  color: (NOTE_COLORS as string[]).includes(row.color)
    ? (row.color as NoteColor)
    : 'none',
  ink: Array.isArray(row.ink) ? row.ink : [],
  template: (PAGE_TEMPLATES as readonly string[]).includes(row.template)
    ? (row.template as PageTemplate)
    : 'blank',
  pageColor: (PAGE_COLORS as readonly string[]).includes(row.page_color)
    ? (row.page_color as PageColor)
    : 'default',
  pinned: Boolean(row.pinned),
  archived: Boolean(row.archived),
  deleted: Boolean(row.deleted),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  rev: row.rev,
})

export const fromNote = (note: Note, owner: string): NoteRow => ({
  id: note.id,
  owner_sub: owner,
  title: note.title,
  body: note.body,
  tags: note.tags,
  folder: note.folder,
  color: note.color,
  ink: note.ink,
  template: note.template,
  page_color: note.pageColor,
  pinned: note.pinned,
  archived: note.archived,
  deleted: note.deleted,
  rev: note.rev,
  created_at: note.createdAt,
  updated_at: note.updatedAt,
})

export const toNotebook = (row: NotebookRow): Notebook => ({
  id: row.id,
  name: row.name,
  deleted: Boolean(row.deleted),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const fromNotebook = (book: Notebook, owner: string): NotebookRow => ({
  id: book.id,
  owner_sub: owner,
  name: book.name,
  deleted: book.deleted,
  created_at: book.createdAt,
  updated_at: book.updatedAt,
})

/** The signed-in account, or null when the session has gone. */
export async function sessionUser(): Promise<AuthUser | null> {
  const client = await getSupabase()
  const { data } = await client.auth.getUser()
  const user = data.user
  if (!user) return null
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>
  const name =
    (typeof metadata.full_name === 'string' && metadata.full_name) ||
    (typeof metadata.name === 'string' && metadata.name) ||
    (user.email ?? '').split('@')[0] ||
    ''
  return {
    id: user.id,
    email: user.email ?? '',
    name: name.slice(0, 60),
  }
}
