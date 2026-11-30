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
  onClose,
}: {
  commands: Command[]
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const { dialogRef, dialogProps } = useModalDialog(onClose)

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr')
    if (!needle) return commands
    return commands.filter((command) =>
      `${command.label} ${command.hint ?? ''}`
        .toLocaleLowerCase('tr')
        .includes(needle),
    )
  }, [commands, query])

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
            filtered.map((command, index) => (
              <button
                key={command.id}
                type="button"
                role="option"
                aria-selected={index === active}
                data-command-active={index === active ? 'true' : undefined}
                className={index === active ? 'command__item is-active' : 'command__item'}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(command)}
              >
                <span>{command.label}</span>
                {command.hint && <small>{command.hint}</small>}
                {command.shortcut && (
                  <kbd className="command__key">{command.shortcut}</kbd>
                )}
              </button>
            ))
          ) : (
            <p className="command__empty">Bu ada uyan komut yok.</p>
          )}
        </div>
        <footer className="command__foot">
          <span>↑↓ gez</span>
          <span>↵ çalıştır</span>
          <span>esc kapat</span>
        </footer>
      </div>
    </dialog>,
    document.body,
  )
}
