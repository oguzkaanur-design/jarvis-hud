import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Command as Palette } from 'cmdk'
import type { Note } from '../shared/types'
import { fold, queryTokens } from './search'
import { useModalDialog } from './useDialog'

export type Command = {
  id: string
  label: string
  hint?: string
  shortcut?: string
  run: () => void
}

/** The palette is a jump list; the oldest notes stay in the library. */
const NOTE_LIMIT = 60

/**
 * Turkish-aware match score for cmdk. Matching is folded, so “ISIK” finds
 * “ışık” and “İstanbul” folds like “istanbul”; every word of the query has to
 * appear somewhere in the item. 0 hides the row.
 */
function matchScore(
  value: string,
  search: string,
  keywords?: string[],
): number {
  const needle = fold(search).trim()
  if (!needle) return 1
  // A row whose value is an opaque id (notes) is matched on its keywords only,
  // so uuid letters never produce false hits.
  const haystack = fold(
    (keywords && keywords.length ? keywords : [value]).join(' '),
  )
  const words = haystack.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  // Word prefixes rank first: “ışık” must beat a hint that merely contains it
  // (“değişiklikleri”), which is exactly how a substring score would rank.
  const tokens = queryTokens(search)
  if (!tokens.length) return haystack.includes(needle) ? 0.9 : 0
  if (tokens.every((token) => words.some((word) => word.startsWith(token))))
    return 1
  return tokens.every((token) => words.some((word) => word.includes(token)))
    ? 0.6
    : 0
}

/** Folder and tags, as one muted line under the title. */
function noteHint(note: Note): string {
  const tags = note.tags
    .slice(0, 2)
    .map((tag) => `#${tag}`)
    .join(' ')
  return [note.folder, tags].filter(Boolean).join(' · ')
}

/**
 * Ctrl/⌘+K palette: the actions used every day, plus the notes themselves.
 * cmdk owns filtering, selection and keyboard movement; the markup keeps the
 * same classes the notes app already styles, so no new look is introduced.
 */
export function CommandPalette({
  commands,
  notes,
  pinnedCommands,
  onTogglePin,
  onOpenNote,
  onClose,
}: {
  commands: Command[]
  notes: Note[]
  pinnedCommands: string[]
  onTogglePin: (id: string) => void
  onOpenNote: (noteId: string) => void
  onClose: () => void
}) {
  const { dialogRef, dialogProps } = useModalDialog(onClose)
  const pinnedIds = useMemo(() => new Set(pinnedCommands), [pinnedCommands])

  const pinned = useMemo(() => {
    const byId = new Map(commands.map((command) => [command.id, command]))
    const seen = new Set<string>()
    const list: Command[] = []
    for (const id of pinnedCommands) {
      const command = byId.get(id)
      if (!command || seen.has(command.id)) continue
      seen.add(command.id)
      list.push(command)
    }
    return list
  }, [commands, pinnedCommands])

  const rest = useMemo(
    () => commands.filter((command) => !pinnedIds.has(command.id)),
    [commands, pinnedIds],
  )

  const jumpList = useMemo(
    () =>
      notes
        .filter((note) => !note.deleted)
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .slice(0, NOTE_LIMIT),
    [notes],
  )

  const run = (command: Command) => {
    command.run()
    onClose()
  }

  const row = (command: Command) => {
    const isPinned = pinnedIds.has(command.id)
    return (
      <Palette.Item
        key={command.id}
        className="command__item"
        value={`${command.label} ${command.hint ?? ''}`}
        onSelect={() => run(command)}
      >
        <span>{command.label}</span>
        {command.hint && <small>{command.hint}</small>}
        {command.shortcut && (
          <kbd className="command__key">{command.shortcut}</kbd>
        )}
        <button
          type="button"
          className="command__pin"
          aria-label={
            isPinned
              ? `${command.label} sabitini kaldır`
              : `${command.label} komutunu sabitle`
          }
          aria-pressed={isPinned}
          title={isPinned ? 'Sabitten kaldır' : 'Sabitle'}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation()
            onTogglePin(command.id)
          }}
        >
          <span aria-hidden="true">{isPinned ? '★' : '☆'}</span>
        </button>
      </Palette.Item>
    )
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      className="modal command-modal"
      aria-label="Komut paleti"
      {...dialogProps}
    >
      <button
        className="modal__scrim"
        aria-label="Kapat"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className="modal__card command">
        <Palette
          label="Komut paleti"
          className="command__root"
          filter={matchScore}
          loop
          /* Ctrl/⌘+K belongs to the app: it toggles this dialog. */
          vimBindings={false}
        >
          <Palette.Input
            data-autofocus
            className="command__input"
            placeholder="Not ya da komut ara… (yeni not, ayarlar, ışık)"
            aria-label="Not ya da komut ara"
          />
          <Palette.List className="command__list">
            <Palette.Empty className="command__empty">
              Bu ada uyan not ya da komut yok.
            </Palette.Empty>

            {pinned.length > 0 && (
              <Palette.Group heading="Sabitlenenler" className="command__group">
                {pinned.map(row)}
              </Palette.Group>
            )}

            <Palette.Group heading="Komutlar" className="command__group">
              {rest.map(row)}
            </Palette.Group>

            {jumpList.length > 0 && (
              <Palette.Group heading="Notlar" className="command__group">
                {jumpList.map((note) => {
                  const title = note.title.trim() || 'Başlıksız not'
                  const hint = noteHint(note)
                  return (
                    <Palette.Item
                      key={note.id}
                      className="command__item"
                      /* The id is the identity; the visible title may be empty. */
                      value={note.id}
                      keywords={[title, note.folder, ...note.tags]}
                      onSelect={() => {
                        onOpenNote(note.id)
                        onClose()
                      }}
                    >
                      <span>{title}</span>
                      {hint && <small>{hint}</small>}
                      {note.archived && (
                        <em className="command__tag">Arşiv</em>
                      )}
                    </Palette.Item>
                  )
                })}
              </Palette.Group>
            )}
          </Palette.List>
          <footer className="command__foot">
            <span>↑↓ gez</span>
            <span>↵ aç</span>
            <span>★ sabitle</span>
            <span>esc kapat</span>
          </footer>
        </Palette>
      </div>
    </dialog>,
    document.body,
  )
}
