import { useEffect, useRef } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  RefObject,
} from 'react'
import { motion, useDragControls, useMotionValue } from 'motion/react'
import type { WidgetPosition } from './layout'
import { SPRING } from './shared'

/** Shared by every grip's `aria-describedby`; the board renders it once. */
export const DRAG_HELP_ID = 'hud-widget-drag-help'

export function WidgetDrag({
  id,
  boardRef,
  position,
  onMove,
  expanded,
  onToggleSize,
  onRemove,
  tier,
  children,
}: {
  id: string
  boardRef: RefObject<HTMLDivElement | null>
  position: WidgetPosition
  onMove: (id: string, x: number, y: number) => void
  expanded: boolean
  onToggleSize: (id: string) => void
  onRemove?: () => void
  tier?: 'primary' | 'ambient'
  children: ReactNode
}) {
  const controls = useDragControls()
  const x = useMotionValue(position.x)
  const y = useMotionValue(position.y)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    x.set(position.x)
    y.set(position.y)
  }, [position.x, position.y, x, y])

  /**
   * The WCAG 2.2 keyboard path for dragging: arrows nudge the card by 8px and
   * Shift jumps 32px, clamped to the board the same way pointer drags are.
   */
  const keyboardMove = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 32 : 8
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()

    let nextX = x.get() + dx
    let nextY = y.get() + dy
    const board = boardRef.current
    const wrap = wrapRef.current
    if (board && wrap) {
      const bounds = board.getBoundingClientRect()
      const box = wrap.getBoundingClientRect()
      const layoutLeft = box.left - x.get()
      const layoutTop = box.top - y.get()
      nextX = Math.min(
        Math.max(nextX, bounds.left - layoutLeft),
        bounds.right - layoutLeft - box.width,
      )
      nextY = Math.min(
        Math.max(nextY, bounds.top - layoutTop),
        bounds.bottom - layoutTop - box.height,
      )
    }
    nextX = Math.max(-2400, Math.min(2400, nextX))
    nextY = Math.max(-2400, Math.min(2400, nextY))
    if (nextX === x.get() && nextY === y.get()) return
    x.set(nextX)
    y.set(nextY)
    onMove(id, nextX, nextY)
  }

  return (
    <motion.div
      ref={wrapRef}
      // The Today card uses this stable anchor to reveal the timer card.
      id={`hud-widget-${id}`}
      className={`hud-dragwrap${expanded ? ' is-expanded' : ''}${
        tier ? ` hud-dragwrap--${tier}` : ''
      }`}
      drag
      dragControls={controls}
      dragListener={false}
      dragConstraints={boardRef}
      dragElastic={0.04}
      dragMomentum={false}
      onDragEnd={() => onMove(id, x.get(), y.get())}
      style={{ x, y }}
      whileDrag={{ zIndex: 40, scale: 1.02 }}
      transition={SPRING}
    >
      <button
        type="button"
        className="hud-dragwrap__grip"
        aria-label="Widget'ı taşı"
        aria-describedby={DRAG_HELP_ID}
        title="Taşımak için sürükle · yön tuşları"
        onPointerDown={(event) => controls.start(event)}
        onKeyDown={keyboardMove}
      >
        <span aria-hidden="true">⠿</span>
      </button>
      <button
        type="button"
        className="hud-dragwrap__resize"
        aria-label={expanded ? 'Widget\u2019ı küçült' : 'Widget\u2019ı büyüt'}
        aria-pressed={expanded}
        title={expanded ? 'Küçült' : 'Büyüt'}
        onClick={() => onToggleSize(id)}
      >
        {expanded ? 'Küçült' : 'Büyüt'}
      </button>
      {onRemove && (
        <button
          type="button"
          className="hud-dragwrap__remove"
          aria-label="Widget'ı kokpitten kaldır"
          title="Kaldır"
          onClick={onRemove}
        >
          ×
        </button>
      )}
      {children}
    </motion.div>
  )
}

/* -------------------------------- timer ---------------------------------- */

