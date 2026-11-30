/**
 * Small, dependency-free diff for the AI preview.
 *
 * Notes are at most 24.000 characters, but a naive word-level LCS over that
 * much text is still too much work on a phone. Lines are matched first and
 * only the changed line pairs are compared word by word; when a pair is huge
 * it falls back to "whole line removed/added".
 */

export type DiffKind = 'same' | 'add' | 'remove'

export type DiffPart = {
  kind: DiffKind
  text: string
}

const MAX_LINES = 700
const MAX_WORDS = 1400
const MAX_WORD_CELLS = 2_500_000

const splitLines = (text: string): string[] => text.split('\n')

const words = (line: string): string[] => line.match(/\s+|[^\s]+/g) ?? []

/** Classic LCS direction table; only the directions are kept. */
function lcsOps(left: string[], right: string[]): DiffKind[] {
  const rows = left.length
  const cols = right.length
  const dp = new Uint32Array((rows + 1) * (cols + 1))
  const stride = cols + 1
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      dp[i * stride + j] =
        left[i] === right[j]
          ? dp[(i + 1) * stride + j + 1]! + 1
          : Math.max(dp[(i + 1) * stride + j]!, dp[i * stride + j + 1]!)
    }
  }

  const ops: DiffKind[] = []
  let i = 0
  let j = 0
  while (i < rows && j < cols) {
    if (left[i] === right[j]) {
      ops.push('same')
      i += 1
      j += 1
    } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + j + 1]!) {
      ops.push('remove')
      i += 1
    } else {
      ops.push('add')
      j += 1
    }
  }
  while (i < rows) {
    ops.push('remove')
    i += 1
  }
  while (j < cols) {
    ops.push('add')
    j += 1
  }
  return ops
}

function push(parts: DiffPart[], kind: DiffKind, text: string): void {
  if (!text) return
  const last = parts[parts.length - 1]
  if (last?.kind === kind) last.text += text
  else parts.push({ kind, text })
}

/** Compares two lines and keeps the trailing newline on the last part. */
function diffLine(before: string, after: string): DiffPart[] {
  const left = words(before)
  const right = words(after)
  if (
    !left.length ||
    !right.length ||
    left.length > MAX_WORDS ||
    right.length > MAX_WORDS ||
    left.length * right.length > MAX_WORD_CELLS
  )
    return [
      ...(before ? [{ kind: 'remove' as const, text: before }] : []),
      ...(after ? [{ kind: 'add' as const, text: after }] : []),
    ]

  const parts: DiffPart[] = []
  const ops = lcsOps(left, right)
  let i = 0
  let j = 0
  for (const op of ops) {
    if (op === 'same') {
      push(parts, 'same', left[i++] ?? '')
      j += 1
    } else if (op === 'remove') push(parts, 'remove', left[i++] ?? '')
    else push(parts, 'add', right[j++] ?? '')
  }
  return parts
}

/**
 * Returns a flat stream of unchanged, added and removed runs. Newlines travel
 * inside the runs, so the caller can render them in a `white-space: pre-wrap`
 * block without rebuilding line structure.
 */
export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : []

  const left = splitLines(before)
  const right = splitLines(after)
  if (
    left.length > MAX_LINES ||
    right.length > MAX_LINES ||
    left.length * right.length > 4_000_000
  ) {
    const parts: DiffPart[] = []
    push(parts, 'remove', before)
    push(parts, 'add', after)
    return parts
  }

  const ops = lcsOps(left, right)
  const parts: DiffPart[] = []
  let i = 0
  let j = 0
  let at = 0
  while (at < ops.length) {
    const op = ops[at]!
    if (op === 'same') {
      push(parts, 'same', `${left[i] ?? ''}\n`)
      i += 1
      j += 1
      at += 1
      continue
    }

    // A replacement block: collect the removed and added lines, pair them by
    // position, and diff each pair word by word.
    const removed: string[] = []
    const added: string[] = []
    while (at < ops.length && ops[at] !== 'same') {
      if (ops[at] === 'remove') removed.push(left[i++] ?? '')
      else added.push(right[j++] ?? '')
      at += 1
    }
    const count = Math.max(removed.length, added.length)
    for (let index = 0; index < count; index += 1) {
      const pair = diffLine(removed[index] ?? '', added[index] ?? '')
      for (const part of pair) push(parts, part.kind, part.text)
      push(parts, 'same', '\n')
    }
  }

  // The final newline is a separator, not content; trim one trailing blank
  // line so the preview does not grow every time.
  const last = parts[parts.length - 1]
  if (last?.kind === 'same' && last.text.endsWith('\n')) last.text = last.text.slice(0, -1)
  return parts.filter((part) => part.text.length > 0)
}
