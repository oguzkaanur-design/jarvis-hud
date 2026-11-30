import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalDialog } from './useDialog'

export type Command = {
  id: string
  label: string
  hint?: string
  shortcut?: string
  run: () => void
}

/** Ctrl/⌘+K palette: one searchable list of the actions used every day. */
export function CommandPalette({
  commands,
  pinnedCommands,
  onTogglePin,
  onClose,
}: {
  commands: Command[]
  pinnedCommands: string[]
  onTogglePin: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const { dialogRef, dialogProps } = useModalDialog(onClose)

  const pinnedIds = useMemo(() => new Set(pinnedCommands), [pinnedCommands])

  /**
   * Pins lead the list in the order they were saved. The search and keyboard
   * handlers below still work on this one ordered array.
   */
  const ordered = useMemo(() => {
    if (pinnedCommands.length === 0) return commands
    const byId = new Map(commands.map((command) => [command.id, command]))
    const seen = new Set<string>()
    const first: Command[] = []
    for (const id of pinnedCommands) {
      const command = byId.get(id)
      if (!command || seen.has(command.id)) continue
      seen.add(command.id)
      first.push(command)
    }
    return [...first, ...commands.filter((command) => !seen.has(command.id))]
  }, [commands, pinnedCommands])

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr')
    if (!needle) return ordered
    return ordered.filter((command) =>
      `${command.label} ${command.hint ?? ''}`
        .toLocaleLowerCase('tr')
        .includes(needle),
    )
  }, [ordered, query])

  useEffect(() => {
    input.current?.focus()
  }, [])

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    const selected = list.current?.querySelector<HTMLElement>(
      '[data-command-active="true"]',
    )
    selected?.scrollIntoView({ block: 'nearest' })
  }, [active, filtered])

  const pick = (command: Command) => {
    command.run()
    onClose()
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
        <input
          ref={input}
          data-autofocus
          className="command__input"
          value={query}
          placeholder="Komut ara… (yeni not, ayarlar, arşiv)"
          aria-label="Komut ara"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onClose()
            } else if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActive((index) =>
                filtered.length ? (index + 1) % filtered.length : 0,
              )
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive((index) =>
                filtered.length
                  ? (index - 1 + filtered.length) % filtered.length
                  : 0,
              )
            } else if (event.key === 'Enter' && filtered[active]) {
              event.preventDefault()
              pick(filtered[active])
            }
          }}
        />
        <div className="command__list" ref={list} role="listbox">
          {filtered.length ? (
            filtered.map((command, index) => {
              const isPinned = pinnedIds.has(command.id)
              return (
                <div
                  key={command.id}
                  className={
                    isPinned ? 'command__row is-pinned' : 'command__row'
                  }
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    data-command-active={index === active ? 'true' : undefined}
                    className={
                      index === active
                        ? 'command__item is-active'
                        : 'command__item'
                    }
                    onMouseEnter={() => setActive(index)}
                    onClick={() => pick(command)}
                  >
                    <span>{command.label}</span>
                    {command.hint && <small>{command.hint}</small>}
                    {command.shortcut && (
                      <kbd className="command__key">{command.shortcut}</kbd>
                    )}
                  </button>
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
                </div>
              )
            })
          ) : (
            <p className="command__empty">Bu ada uyan komut yok.</p>
          )}
        </div>
        <footer className="command__foot">
          <span>↑↓ gez</span>
          <span>↵ çalıştır</span>
          <span>★ sabitle</span>
          <span>esc kapat</span>
        </footer>
      </div>
    </dialog>,
    document.body,
  )
}
