import type { Note } from '../shared/types'

/** A highlighted span inside a piece of text. */
export type MatchRange = { start: number; end: number }

export type NoteSearchResult = {
  noteId: string
  score: number
  field: 'title' | 'body' | 'folder' | 'tags'
  /** Spans of the title that matched, ready for mark rendering. */
  titleRanges: MatchRange[]
  /** A readable excerpt around the best hit. */
  snippet: string
  /** Spans of `snippet` that matched. */
  snippetRanges: MatchRange[]
  /** Near spellings that matched, e.g. “yalpak” for “yapmak”. */
  nearWords: string[]
}

export type WordHit = {
  start: number
  end: number
  word: string
  score: number
}

/**
 * How many distinct letters a near word must share with the query. Two finds
 * more (and looser) spellings, four keeps only close ones.
 */
export type SearchLetters = 2 | 3 | 4

const WORD_SOURCE = '[0-9A-Za-zÇĞİIÖŞÜçğıöşü]+'

const FOLD: Record<string, string> = {
  ç: 'c',
  ğ: 'g',
  ı: 'i',
  ö: 'o',
  ş: 's',
  ü: 'u',
  â: 'a',
  î: 'i',
  û: 'u',
}

/**
 * Turkish-aware, length-preserving lower case. Length matters because match
 * offsets are shown directly on the original text.
 */
export function fold(value: string): string {
  return value
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (letter) => FOLD[letter] ?? letter)
}

/** The words of a query, folded and de-duplicated. */
export function queryTokens(query: string): string[] {
  const tokens = (query.match(new RegExp(WORD_SOURCE, 'g')) ?? []).map(fold)
  return [...new Set(tokens.filter(Boolean))]
}

function distinct(value: string): Set<string> {
  return new Set(value)
}

function sharedLetters(left: string, right: string): number {
  const a = distinct(left)
  const b = distinct(right)
  let shared = 0
  for (const letter of a) if (b.has(letter)) shared += 1
  return shared
}

/** Sørensen–Dice similarity over character bigrams, 0–1. */
function diceCoefficient(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const pairs = new Map<string, number>()
  for (let index = 0; index < a.length - 1; index += 1) {
    const pair = a.slice(index, index + 2)
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  let common = 0
  for (let index = 0; index < b.length - 1; index += 1) {
    const pair = b.slice(index, index + 2)
    const count = pairs.get(pair) ?? 0
    if (count > 0) {
      pairs.set(pair, count - 1)
      common += 1
    }
  }
  return (2 * common) / (a.length + b.length - 2)
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0
  let previous: number[] = []
  for (let index = 0; index <= b.length; index += 1) previous[index] = index
  for (let row = 1; row <= a.length; row += 1) {
    const current: number[] = [row]
    for (let column = 1; column <= b.length; column += 1) {
      const substitution = previous[column - 1]! + (a[row - 1] === b[column - 1] ? 0 : 1)
      current[column] = Math.min(
        previous[column]! + 1,
        current[column - 1]! + 1,
        substitution,
      )
    }
    previous = current
  }
  return previous[b.length]!
}

/**
 * Scores a word against a query. Exact and substring hits rank first; after
 * that a word qualifies when it shares at least `minShared` letters and is
 * close enough by edit distance and character pairs. That is what finds
 * “yalpak” and “yalmak” when you type “yapmak”.
 */
function scorePair(
  foldedQuery: string,
  foldedWord: string,
  minShared: SearchLetters,
): number {
  if (!foldedQuery || !foldedWord) return 0
  if (foldedWord === foldedQuery) return 1
  if (foldedWord.startsWith(foldedQuery)) return 0.97
  if (foldedWord.includes(foldedQuery)) return 0.93
  if (foldedQuery.length < minShared) return 0

  const need = Math.min(minShared, distinct(foldedQuery).size)
  if (sharedLetters(foldedQuery, foldedWord) < need) return 0

  const longest = Math.max(foldedQuery.length, foldedWord.length)
  if (Math.abs(foldedQuery.length - foldedWord.length) > Math.max(3, Math.floor(longest * 0.6)))
    return 0

  const pairs = diceCoefficient(foldedQuery, foldedWord)
  const ratio = 1 - editDistance(foldedQuery, foldedWord) / longest
  const combined = pairs * 0.45 + ratio * 0.55
  if (combined < 0.3) return 0
  return Math.min(0.92, 0.36 + combined * 0.55)
}

export function wordScore(
  query: string,
  word: string,
  minShared: SearchLetters = 3,
): number {
  return scorePair(fold(query.trim()), fold(word), minShared)
}

/**
 * Every word in `text` that matches `query`, best first. `limit` caps work on
 * long notes; callers that only need suggestions can keep it high.
 */
export function wordHits(
  text: string,
  query: string,
  limit = 80,
  minShared: SearchLetters = 3,
): WordHit[] {
  const foldedQuery = fold(query.trim())
  if (!foldedQuery || !text) return []
  const hits: WordHit[] = []
  const pattern = new RegExp(WORD_SOURCE, 'g')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    const word = match[0]
    const score = scorePair(foldedQuery, fold(word), minShared)
    if (score <= 0) continue
    hits.push({
      start: match.index,
      end: match.index + word.length,
      word,
      score,
    })
  }
  hits.sort((left, right) => right.score - left.score || left.start - right.start)
  return hits.slice(0, limit)
}

const plainBodies = new WeakMap<Note, string>()

/** Markdown reduced to readable prose for snippets and matching. */
export function plainBody(note: Note): string {
  const cached = plainBodies.get(note)
  if (cached !== undefined) return cached
  const plain = note.body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\{color:#[0-9a-fA-F]{3,8}\}|\{\/color\}/g, ' ')
    .replace(/\{size:[0-9.]+\}|\{\/size\}/g, ' ')
    .replace(/\{u\}|\{\/u\}/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  plainBodies.set(note, plain)
  return plain
}

function makeSnippet(text: string, anchor: number): string {
  if (!text) return ''
  const radius = 120
  let start = Math.max(0, anchor - Math.floor(radius * 0.4))
  let end = Math.min(text.length, start + radius)
  if (start > 0) {
    const space = text.indexOf(' ', start)
    if (space !== -1 && space < anchor) start = space + 1
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end)
    if (space > anchor) end = space
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${
    end < text.length ? '…' : ''
  }`
}

function mergeRanges(ranges: MatchRange[]): MatchRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start)
  const merged: MatchRange[] = []
  for (const range of sorted) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
    else merged.push({ ...range })
  }
  return merged
}

/**
 * Searches one note across title, body, notebook and tags. All query words
 * must match somewhere, so “toplantı karar” narrows instead of widening.
 */
export function searchNote(
  note: Note,
  query: string,
  minShared: SearchLetters = 3,
  onlyTitle = false,
): NoteSearchResult | null {
  const tokens = queryTokens(query)
  if (!tokens.length) return null

  const body = plainBody(note)
  const documents: {
    field: NoteSearchResult['field']
    text: string
    weight: number
  }[] = onlyTitle
    ? [{ field: 'title', text: note.title, weight: 2.4 }]
    : [
        { field: 'title', text: note.title, weight: 2.4 },
        { field: 'body', text: body, weight: 1 },
        { field: 'folder', text: note.folder, weight: 1.1 },
        { field: 'tags', text: note.tags.join(' '), weight: 1.15 },
      ]

  let total = 0
  const best: { field: NoteSearchResult['field']; start: number; word: string; score: number }[] =
    []
  const nearWords: string[] = []

  for (const token of tokens) {
    let top: (typeof best)[number] | null = null
    for (const document of documents) {
      if (!document.text) continue
      const hits = wordHits(document.text, token, 80, minShared)
      const hit = hits[0]
      if (!hit) continue
      // Literal matches outrank a near spelling that happens to sit in a title.
      const weighted =
        hit.score * document.weight + (hit.score >= 0.93 ? 1 : 0)
      if (!top || weighted > top.score)
        top = { field: document.field, start: hit.start, word: hit.word, score: weighted }
      // Keep the near spellings too, not just the best line.
      for (const candidate of hits) {
        if (nearWords.length >= 4) break
        if (fold(candidate.word) === token) continue
        if (nearWords.some((word) => fold(word) === fold(candidate.word))) continue
        nearWords.push(candidate.word)
      }
    }
    if (!top) return null
    total += top.score
    best.push(top)
  }

  let score = total / tokens.length
  const foldedQuery = fold(query.trim())
  if (
    fold(note.title).includes(foldedQuery) ||
    (!onlyTitle && fold(body).includes(foldedQuery))
  )
    score += 0.4

  const titleRanges = mergeRanges(
    tokens.flatMap((token) =>
      wordHits(note.title, token, 8, minShared).map((hit) => ({
        start: hit.start,
        end: hit.end,
      })),
    ),
  )

  const bodyBest = best.find((item) => item.field === 'body')
  const snippet = makeSnippet(body, bodyBest?.start ?? 0)
  const snippetRanges = mergeRanges(
    tokens.flatMap((token) =>
      wordHits(snippet, token, 6, minShared).map((hit) => ({
        start: hit.start,
        end: hit.end,
      })),
    ),
  )

  return {
    noteId: note.id,
    score,
    field: best[0]!.field,
    titleRanges,
    snippet,
    snippetRanges,
    nearWords,
  }
}
