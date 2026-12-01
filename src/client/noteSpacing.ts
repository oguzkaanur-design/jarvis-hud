/**
 * Word-like line spacing presets. The editor's CSS (`:root[data-spacing]`), the
 * PDF builder and the print sheet all read these numbers, so the range picked
 * in the editor is the range that reaches paper.
 *
 * `line` is a line-height factor; `para` is the gap after a block in ems. Keep
 * the CSS variables in `style.css` in sync — `tests/noteSpacing.test.ts` fails
 * as soon as the two disagree.
 */
export type NoteSpacing = 'tight' | 'normal' | 'relaxed' | 'double'

export const NOTE_SPACING: Record<
  NoteSpacing,
  { line: number; para: number }
> = {
  tight: { line: 1.18, para: 0.24 },
  normal: { line: 1.35, para: 0.42 },
  relaxed: { line: 1.6, para: 0.6 },
  double: { line: 2, para: 0.9 },
}

export const NOTE_SPACING_IDS = Object.keys(NOTE_SPACING) as NoteSpacing[]

export const normalizeNoteSpacing = (value: unknown): NoteSpacing =>
  typeof value === 'string' && value in NOTE_SPACING
    ? (value as NoteSpacing)
    : 'normal'

/**
 * The custom properties the print sheet inherits. `#print-root` carries them,
 * so its `.markdown` body follows the same preset as `.rich-input`.
 */
export const noteSpacingStyle = (spacing: NoteSpacing) =>
  ({
    '--note-line': String(NOTE_SPACING[spacing].line),
    '--note-para': `${NOTE_SPACING[spacing].para}em`,
  }) as Record<string, string>
