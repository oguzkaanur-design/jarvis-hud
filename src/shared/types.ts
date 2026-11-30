export type AuthUser = {
  id: string
  email: string
  name: string
}

/** One freehand stroke: colour, width in page units, kind, flat x/y/pressure triples. */
export type InkStroke = {
  c: string
  w: number
  k: 'pen' | 'marker' | 'eraser'
  p: number[]
}

/** Page backgrounds borrowed from Samsung Notes' note styles. */
export const PAGE_TEMPLATES = [
  'blank',
  'lined',
  'lined-narrow',
  'lined-wide',
  'grid',
  'grid-narrow',
  'grid-wide',
  'dot',
  'dot-narrow',
  'dot-wide',
  'oxford',
  'checklist',
  'week',
  'month',
] as const
export type PageTemplate = (typeof PAGE_TEMPLATES)[number]

/** The pastel page tints from the page settings sheet. */
export const PAGE_COLORS = [
  'default',
  'peach',
  'yellow',
  'mint',
  'sky',
  'lilac',
  'pink',
] as const
export type PageColor = (typeof PAGE_COLORS)[number]

export type NoteColor =
  | 'none'
  | 'sand'
  | 'rose'
  | 'mint'
  | 'sky'
  | 'lilac'
  | 'lemon'
  | 'slate'

export type Note = {
  id: string
  title: string
  body: string
  tags: string[]
  folder: string
  color: NoteColor
  ink: InkStroke[]
  template: PageTemplate
  pageColor: PageColor
  pinned: boolean
  archived: boolean
  deleted: boolean
  createdAt: number
  updatedAt: number
  /** Server revision; every local edit raises it so conflicts stay visible. */
  rev: number
}

/** A previous state of a note, as the history panel lists it. */
export type NoteVersionSummary = {
  id: string
  rev: number
  createdAt: number
  title: string
  excerpt: string
  words: number
  strokes: number
  folder: string
}

/** One restorable snapshot; fetched only when the user picks it. */
export type NoteVersion = NoteVersionSummary & {
  body: string
  tags: string[]
  color: NoteColor
  ink: InkStroke[]
  template: PageTemplate
  pageColor: PageColor
}

export type Attachment = {
  id: string
  noteId: string
  name: string
  mime: string
  size: number
  createdAt: number
}

export type StorageAttachment = {
  id: string
  noteId: string
  name: string
  mime: string
  size: number
  createdAt: number
  noteTitle: string
  /** The note is already in the trash, so its files are safe to drop. */
  noteDeleted: boolean
}

export type StorageInfo = {
  count: number
  bytes: number
  /** Per-account attachment allowance. */
  limitBytes: number
  /** Attachments that no live note points at. */
  orphans: { count: number; bytes: number }
  /** Dangling uploads newer than this (unix ms) are given time to sync. */
  cutoff: number
  /** The heaviest attachments, so a full quota can be trimmed in one place. */
  largest: StorageAttachment[]
}

/** A notebook exists even while empty, so it syncs separately from notes. */
export type Notebook = {
  id: string
  name: string
  deleted: boolean
  createdAt: number
  updatedAt: number
}

/** A reusable text snippet in the account's block library. */
export type SavedBlock = {
  id: string
  name: string
  text: string
  createdAt: number
  updatedAt: number
}

/** A block write or deletion travelling to the server. */
export type BlockChange = SavedBlock & { deleted: boolean }

export type BlockSyncResponse = { blocks: SavedBlock[] }

export type SyncRequest = {
  since: number
  changes: Note[]
  notebooks?: Notebook[]
  /** 2 and up: the client understands revisions and conflict copies. */
  protocol?: number
}

export type SyncResponse = {
  notes: Note[]
  applied: Note[]
  notebooks: Notebook[]
  appliedNotebooks: Notebook[]
  cursor: number
  hasMore: boolean
  /** Writes that lost to a newer revision; the incoming text is kept as a copy. */
  conflicts?: { noteId: string; kept: Note; copy: Note }[]
}

export type Session = { user: AuthUser | null }

export type TextRange = { start: number; end: number }

/** Why the server picked a search hit, shown as a small badge. */
export type SearchWhy = 'title' | 'body' | 'tag' | 'folder'

export type SearchHit = {
  noteId: string
  title: string
  folder: string
  tags: string[]
  archived: boolean
  updatedAt: number
  snippet: string
  snippetRanges: TextRange[]
  titleRanges: TextRange[]
  why: SearchWhy
  score: number
}

export type SearchResponse = {
  query: string
  hits: SearchHit[]
  total: number
  scanned: number
  took: number
  /** True when no note matched every word and the words were OR-ed. */
  relaxed: boolean
}

export type BackupKind = 'auto' | 'manual'

/** One weekly/manual snapshot kept in R2, as the settings panel lists it. */
export type BackupInfo = {
  id: string
  /** ISO week the automatic backup belongs to, e.g. 2026-W47. */
  week: string
  kind: BackupKind
  createdAt: number
  noteCount: number
  notebookCount: number
  size: number
}

export type BackupOverview = {
  backups: BackupInfo[]
  lastBackupAt: number | null
  nextDueAt: number | null
  /** Last automatic backup attempt, successful or not. */
  lastAttemptAt: number | null
  /** Why the last automatic attempt failed; empty after a success. */
  lastError: string
  /** True when the last successful backup is more than a week old. */
  overdue: boolean
  /** False when the deployment has no R2 binding. */
  weekly: boolean
  keep: number
}

/** What an approved backup restore actually wrote. */
export type BackupRestoreResult = {
  backupId: string
  notesRestored: number
  notesKept: number
  notebooksRestored: number
  notebooksKept: number
  restoredAt: number
}

/** A restore rehearsal: what a backup contains and what restoring it would do. */
export type BackupReport = {
  ok: boolean
  backup: BackupInfo
  checksumOk: boolean
  counts: {
    notes: number
    notebooks: number
    attachments: number
    notesWouldRestore: number
    notesKept: number
    notebooksWouldRestore: number
    notebooksKept: number
    missingAttachments: number
  }
  warnings: string[]
  checkedAt: number
}

/* --------------------------------- weather -------------------------------- */

/** Current conditions returned by the Worker's Open-Meteo proxy. */
export type WeatherCurrent = {
  time: string
  temperature: number
  apparentTemperature: number
  humidity: number
  precipitation: number
  weatherCode: number
  windSpeed: number
  windGust: number
  pressure: number
  isDay: boolean
}

/** One day of the seven-day HUD forecast. */
export type WeatherDay = {
  date: string
  weatherCode: number
  max: number
  min: number
  precipitationProbability: number | null
  precipitationSum: number | null
  windSpeedMax: number | null
  uvIndexMax: number | null
  sunrise: string | null
  sunset: string | null
}

/** One point of the next 24 hours, used by the detailed sheet. */
export type WeatherHour = {
  time: string
  temperature: number
  weatherCode: number
  precipitationProbability: number | null
}

export type WeatherForecast = {
  current: WeatherCurrent
  daily: WeatherDay[]
  hourly: WeatherHour[]
  updatedAt: number
}
