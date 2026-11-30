/**
 * Jarvis Panosu — the module dock.
 *
 * Notlar is the module this app renders; Gmail, Outlook and Google Drive
 * open in their own web apps, so the dock simply links out with no
 * server of our own to keep running.
 *
 * The tiles behave like a macOS dock: they swell towards the pointer with a
 * spring and carry a running-app dot when active. No app state is touched.
 */
import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'

export const GMAIL_URL = 'https://mail.google.com/'
export const OUTLOOK_URL = 'https://outlook.live.com/'
export const CALENDAR_URL = 'https://outlook.live.com/calendar/'
export const DRIVE_URL = 'https://drive.google.com/'

type Module = {
  id: 'notes' | 'calendar' | 'drive'
  label: string
  hint: string
  glyph: string
  /** Where the module lives: in this app, in another service, or nowhere yet. */
  state: 'active' | 'soon' | 'external'
  href?: string
}

const MODULES: Module[] = [
  {
    id: 'notes',
    label: 'Notlar',
    hint: 'aktif modül',
    glyph: '📝',
    state: 'active',
  },
  {
    id: 'calendar',
    label: 'Takvim',
    hint: 'Outlook',
    glyph: '📅',
    state: 'external',
    href: CALENDAR_URL,
  },
  {
    id: 'drive',
    label: 'Drive',
    hint: 'Google Drive',
    glyph: '📂',
    state: 'external',
    href: DRIVE_URL,
  },
]

const DOCK_SPRING = { type: 'spring', stiffness: 420, damping: 24 } as const
const DOCK_HOVER = { scale: 1.07, y: -3 }
const DOCK_TAP = { scale: 0.96 }

export function JarvisModules({ onNotes }: { onNotes?: () => void }) {
  const [notice, setNotice] = useState('')
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  const announce = (message: string) => {
    setNotice(message)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 2600)
  }

  return (
    <section className="jv-dock" aria-label="Jarvis Panosu">
      <p className="jv-dock__label">
        <span className="jv-dock__spark" aria-hidden="true" />
        Jarvis Panosu
      </p>
      <ul className="jv-dock__list">
        {MODULES.map((item) => {
          const soon = item.state === 'soon'
          const className = [
            'jv-mod',
            item.state === 'active' ? 'jv-mod--on' : '',
            item.state === 'external' ? 'jv-mod--out' : '',
          ]
            .filter(Boolean)
            .join(' ')

          const body = (
            <>
              <span className="jv-mod__glyph" aria-hidden="true">
                {item.glyph}
              </span>
              <span className="jv-mod__text">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              {soon && <span className="jv-mod__badge">Yakında</span>}
              {item.state === 'active' && (
                <span className="jv-mod__dot" aria-hidden="true" />
              )}
            </>
          )

          if (item.href)
            return (
              <li key={item.id}>
                <motion.a
                  className={className}
                  href={item.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  title={`${item.label} — ${item.hint} (yeni sekmede açılır)`}
                  whileHover={DOCK_HOVER}
                  whileTap={DOCK_TAP}
                  transition={DOCK_SPRING}
                >
                  {body}
                  <span className="sr-only"> (yeni sekmede açılır)</span>
                </motion.a>
              </li>
            )

          return (
            <li key={item.id}>
              <motion.button
                type="button"
                className={className}
                aria-current={item.state === 'active' ? 'page' : undefined}
                whileHover={DOCK_HOVER}
                whileTap={DOCK_TAP}
                transition={DOCK_SPRING}
                onClick={() => {
                  if (item.state === 'active') {
                    onNotes?.()
                    return
                  }
                  announce(
                    `${item.label} henüz bağlı değil — Metis Suite kurulduğunda buradan açılacak.`,
                  )
                }}
              >
                {body}
              </motion.button>
            </li>
          )
        })}
      </ul>
      <p className="jv-dock__notice" role="status" aria-live="polite">
        {notice}
      </p>
    </section>
  )
}
