/**
 * Aceternity-style card interactions.
 *
 * · Spotlight: a radial glow follows the pointer inside the card; its centre
 *   comes from the pointer coordinates, so the light really travels with the
 *   cursor instead of fading a fixed gradient.
 * · 3D tilt: the card rotates on both axes from the pointer position and is
 *   sprung back to rest when the pointer leaves.
 *
 * Both effects are skipped on touch devices and when the visitor asks for
 * reduced motion. No app state is read or written here.
 */
import type { ReactNode } from 'react'
import {
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
} from 'motion/react'

function allowsTilt(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

const SETTLE = { type: 'spring', stiffness: 260, damping: 24, mass: 0.7 } as const

export function SpotlightTiltCard({
  className,
  children,
  onClick,
  ariaLabel,
}: {
  className?: string
  children: ReactNode
  onClick?: () => void
  ariaLabel?: string
}) {
  /** Pointer position in pixels, for the spotlight gradient. */
  const gx = useMotionValue(-400)
  const gy = useMotionValue(-400)
  const spotOpacity = useMotionValue(0)

  /** Tilt in degrees, written directly from the pointer position. */
  const rotateX = useMotionValue(0)
  const rotateY = useMotionValue(0)

  const glare = useMotionTemplate`radial-gradient(340px circle at ${gx}px ${gy}px, color-mix(in srgb, var(--accent) 16%, transparent), color-mix(in srgb, #fff 5%, transparent) 42%, transparent 70%)`

  return (
    <motion.button
      type="button"
      className={className ? `bento-card ${className}` : 'bento-card'}
      aria-label={ariaLabel}
      onClick={onClick}
      style={{
        rotateX,
        rotateY,
        transformPerspective: 1100,
        transformStyle: 'preserve-3d',
      }}
      whileTap={{ scale: 0.995 }}
      onPointerMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        const x = event.clientX - rect.left
        const y = event.clientY - rect.top
        gx.set(x)
        gy.set(y)
        spotOpacity.set(1)
        if (!allowsTilt()) return
        rotateX.set(((y / rect.height) - 0.5) * -13)
        rotateY.set(((x / rect.width) - 0.5) * 17)
      }}
      onPointerLeave={() => {
        spotOpacity.set(0)
        animate(rotateX, 0, SETTLE)
        animate(rotateY, 0, SETTLE)
        gx.set(-400)
        gy.set(-400)
      }}
    >
      <motion.span
        className="bento-card__spot"
        aria-hidden="true"
        style={{ background: glare, opacity: spotOpacity }}
      />
      <span className="bento-card__inner">{children}</span>
    </motion.button>
  )
}
