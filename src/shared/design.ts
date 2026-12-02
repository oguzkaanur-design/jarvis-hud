/**
 * Two ways to read the same notebook.
 *
 * `classic` is the editorial Mürekkep 2.x shell: rail, index and paper page.
 * `modern` is the digital notebook: a shelf of book covers, page-like notes and
 * a grouped tool desk around the same editor.
 *
 * The value travels with the account, so it is normalized on every read: an old
 * save without the field, a hand-edited localStorage entry or a value written by
 * a newer client all fall back to Classic instead of breaking the shell.
 */
export type NotesDesign = 'classic' | 'modern'

export const DEFAULT_NOTES_DESIGN: NotesDesign = 'classic'

export const NOTES_DESIGNS: {
  id: NotesDesign
  name: string
  hint: string
}[] = [
  {
    id: 'classic',
    name: 'Klasik',
    hint: 'Editoryal masa: kenar menüsü, dizin ve kâğıt sayfa.',
  },
  {
    id: 'modern',
    name: 'Modern',
    hint: 'Dijital defter: kitap rafı, sayfa notları ve araç masası.',
  },
]

/** Anything that is not exactly `modern` is Classic, the existing design. */
export function normalizeNotesDesign(value: unknown): NotesDesign {
  return value === 'modern' ? 'modern' : 'classic'
}
