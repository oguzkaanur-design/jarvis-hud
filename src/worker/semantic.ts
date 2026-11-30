/** A note row as PostgREST returns it for the semantic index. */
export type NoteDoc = {
  id: string
  title: string
  body: string
  updated_at: number
}

export type VectorRow = {
  note_id: string
  updated_at: number
  vector: number[]
}

export type RankedNote = {
  note: NoteDoc
  score: number
}

/** Note bodies are rich HTML; models get readable text without tags. */
export const notePlainText = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .trim()

/** Embedding models cap the input; the title and opening lines carry the topic. */
export const embeddingText = (note: NoteDoc): string =>
  `${note.title}\n${notePlainText(note.body)}`.replace(/\s+/g, ' ').trim().slice(0, 3000)

export function cosine(left: number[], right: number[]): number {
  if (!left.length || left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  if (!leftNorm || !rightNorm) return 0
  return dot / Math.sqrt(leftNorm * rightNorm)
}

/** Best matches first, with a floor that keeps unrelated notes out of context. */
export function rankNotes(
  query: number[],
  vectors: VectorRow[],
  notes: NoteDoc[],
  limit = 6,
): RankedNote[] {
  const byId = new Map(notes.map((note) => [note.id, note]))
  const scored: RankedNote[] = []
  for (const row of vectors) {
    const note = byId.get(row.note_id)
    if (!note) continue
    const score = cosine(query, row.vector)
    if (score < 0.15) continue
    scored.push({ note, score })
  }
  return scored
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, limit))
}

/** Keeps the prompt inside the model context while preserving source labels. */
export function buildContext(hits: RankedNote[], maxChars = 12_000): string {
  const parts: string[] = []
  let used = 0
  for (const [index, hit] of hits.entries()) {
    const body = notePlainText(hit.note.body)
    const header = `[${index + 1}] ${hit.note.title.trim() || 'Başlıksız not'}`
    const room = Math.max(0, maxChars - used - header.length - 8)
    if (room < 80) break
    const excerpt = body.slice(0, room)
    parts.push(`${header}\n${excerpt}`)
    used += header.length + excerpt.length + 2
  }
  return parts.join('\n\n---\n\n')
}
