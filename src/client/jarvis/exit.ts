import type { Note } from '../../shared/types'
import { noteTasks, uncheckAllTasks } from '../taskList'

/** The dedicated note and tag that hold the user's leaving-home ritual. */
export const EXIT_TITLE = 'Evden çıkış'
export const EXIT_TAG = 'evden-cikis'

const same = (left: string, right: string): boolean =>
  left.trim().toLocaleLowerCase('tr') === right.trim().toLocaleLowerCase('tr')

/**
 * The exit checklist is a normal note, so its items use the same `- [ ]`
 * parser, editor and sync path as every other checklist. The tag keeps the
 * note findable after a rename; the title is a fallback for notes created by
 * hand before the tag existed.
 */
export function findExitNote(notes: readonly Note[]): Note | null {
  const live = notes.filter((note) => !note.deleted)
  return (
    live.find((note) => note.tags.some((tag) => same(tag, EXIT_TAG))) ??
    live.find((note) => same(note.title, EXIT_TITLE)) ??
    null
  )
}

/** The card only renders real items; empty task placeholders stay in the note. */
export function exitTasks(note: Note | null) {
  return note ? noteTasks(note).filter((task) => task.text) : []
}

/**
 * The once-per-day reset. A missing `exitDay` is the first run after this
 * preference was introduced: adopt today without touching checks that already
 * belong to the user's list. Only a recorded earlier day clears the boxes.
 */
export function exitDayReset(
  day: string,
  exitDay: string | undefined,
  body: string,
): { day: string; body: string | null } | null {
  if (exitDay === day) return null
  if (exitDay === undefined) return { day, body: null }
  const next = uncheckAllTasks(body)
  return { day, body: next === body ? null : next }
}
