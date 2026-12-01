import type { Note } from './types'

/** A checklist line: `- [ ] metin`, `* [x] metin`, indented or not. */
const TASK_LINE = /^(\s*[-*+]\s+\[)([ xX])(\])([ \t]*)(.*)$/

export type TaskEntry = {
  /** 0-based order of the task line inside the note's Markdown body. */
  index: number
  done: boolean
  text: string
  /** Local midnight of the optional `@2026-11-20` suffix, or null. */
  dueAt: number | null
}

/** A due date at the end of a task: `@2026-11-20` or `@20.11.2026`. */
const DUE_SUFFIX = /\s+@(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})\s*$/

/** Parses the suffix, returning the clean text and the local day it means. */
export function splitTaskDue(source: string): {
  text: string
  dueAt: number | null
} {
  const match = DUE_SUFFIX.exec(source)
  if (!match) return { text: source.trim(), dueAt: null }
  const raw = match[1] ?? ''
  const parts = raw.includes('-')
    ? raw.split('-').map(Number)
    : raw.split('.').map(Number)
  const [year, month, day] = raw.includes('-') ? parts : [parts[2], parts[1], parts[0]]
  const date = new Date(year ?? 0, (month ?? 1) - 1, day ?? 1)
  const valid =
    date.getFullYear() === year &&
    date.getMonth() === (month ?? 1) - 1 &&
    date.getDate() === day
  return {
    text: source.slice(0, match.index).trim(),
    dueAt: valid ? date.getTime() : null,
  }
}

/** Adds, replaces or removes the due-date suffix of the Nth task. */
export function setTaskDue(
  markdown: string,
  index: number,
  due: string | null,
): string {
  let seen = -1
  return markdown
    .split('\n')
    .map((line) => {
      const match = TASK_LINE.exec(line)
      if (!match) return line
      seen += 1
      if (seen !== index) return line
      const clean = (match[5] ?? '').replace(DUE_SUFFIX, '').trimEnd()
      const next = due ? `${clean} @${due}` : clean
      return `${match[1]}${match[2]}${match[3]}${match[4]}${next}`
    })
    .join('\n')
}

/** Flips the checkbox of the Nth task line, leaving every other byte alone. */
export function toggleTaskAt(markdown: string, index: number): string {
  let seen = -1
  return markdown
    .split('\n')
    .map((line) => {
      const match = TASK_LINE.exec(line)
      if (!match) return line
      seen += 1
      if (seen !== index) return line
      const mark = (match[2] ?? '').toLowerCase() === 'x' ? ' ' : 'x'
      return `${match[1]}${mark}${match[3]}${match[4]}${match[5]}`
    })
    .join('\n')
}

/** One user-entered checklist item is one line, never a paragraph. */
const cleanTaskText = (source: string): string =>
  source.replace(/\s*\n+\s*/g, ' ').replace(/\s+/g, ' ').trim()

/** Adds an unchecked item after the note's existing content. */
export function appendTask(markdown: string, text: string): string {
  const clean = cleanTaskText(text)
  if (!clean) return markdown
  const base = markdown.replace(/\s+$/, '')
  return `${base}${base ? '\n' : ''}- [ ] ${clean}`
}

/** Replaces the visible text of the Nth task without losing its due suffix. */
export function updateTaskText(
  markdown: string,
  index: number,
  text: string,
): string {
  const clean = cleanTaskText(text)
  if (!clean) return markdown
  let seen = -1
  return markdown
    .split('\n')
    .map((line) => {
      const match = TASK_LINE.exec(line)
      if (!match) return line
      seen += 1
      if (seen !== index) return line
      const current = match[5] ?? ''
      const due = DUE_SUFFIX.exec(current)
      const suffix = due ? current.slice(due.index) : ''
      return `${match[1]}${match[2]}${match[3]}${match[4]}${clean}${suffix}`
    })
    .join('\n')
}

/** Removes the Nth task line and leaves prose and the other items untouched. */
export function removeTaskAt(markdown: string, index: number): string {
  let seen = -1
  return markdown
    .split('\n')
    .filter((line) => {
      if (!TASK_LINE.test(line)) return true
      seen += 1
      return seen !== index
    })
    .join('\n')
}

/** Clears completed boxes in a dedicated checklist without touching its items. */
export function uncheckAllTasks(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => {
      const match = TASK_LINE.exec(line)
      if (!match || (match[2] ?? '').toLowerCase() !== 'x') return line
      return `${match[1]} ${match[3]}${match[4]}${match[5]}`
    })
    .join('\n')
}

/** Markdown inline styling removed, so a task reads as a plain sentence. */
export function taskLabel(source: string): string {
  return source
    .replace(/\{color:#[0-9a-f]{3,8}\}/gi, '')
    .replace(/\{\/color\}/gi, '')
    .replace(/\{size:[0-9.]+\}/gi, '')
    .replace(/\{\/size\}/gi, '')
    .replace(/\{u\}|\{\/u\}/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^[\]\n]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~=]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function noteTasks(note: Pick<Note, 'body'>): TaskEntry[] {
  const entries: TaskEntry[] = []
  let index = -1
  for (const line of note.body.split('\n')) {
    const match = TASK_LINE.exec(line)
    if (!match) continue
    index += 1
    const due = splitTaskDue(taskLabel(match[5] ?? ''))
    entries.push({
      index,
      done: (match[2] ?? '').toLowerCase() === 'x',
      text: due.text,
      dueAt: due.dueAt,
    })
  }
  return entries
}

/** Open, non-empty tasks in one note. */
export function countOpenTasks(note: Pick<Note, 'body'>): number {
  let count = 0
  for (const task of noteTasks(note)) if (!task.done && task.text) count += 1
  return count
}
