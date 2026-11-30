/**
 * Shared runtime bits for the cockpit.
 *
 * `useHudIntro` keeps the entrance choreography to the first time the cockpit
 * is shown in a session. Opening a note and coming back remounts the HUD, and
 * replaying thirteen spring entrances on every return is exhausting. The flag
 * lives at module scope, so the first mount plays the animation and later
 * mounts render straight into their resting state (`initial={false}`).
 *
 * `HudSkeleton` reserves the same space the loaded content will take, so a
 * pending widget does not push the board around when its data arrives.
 */
import { useEffect, useRef } from 'react'

const booted = new Set<string>()

/**
 * True only while this surface's first-ever entrance is playing. Separate
 * channels keep the dock's slide-in from consuming the board's entrance.
 */
export function useHudIntro(channel = 'hud'): boolean {
  // The ref freezes the answer for the life of this mount: a re-render caused
  // by a weather refresh or a drag can never restart an entrance.
  const intro = useRef(!booted.has(channel))
  useEffect(() => {
    booted.add(channel)
  }, [channel])
  return intro.current
}

const LINE_WIDTHS = ['92%', '74%', '58%', '84%']

/** Quiet placeholder lines sized like real copy, with a hidden live label. */
export function HudSkeleton({
  lines = 3,
  inline = false,
}: {
  lines?: number
  inline?: boolean
}) {
  if (inline) {
    return (
      <span className="hud-skel__line hud-skel__line--inline" aria-hidden="true" />
    )
  }
  return (
    <span className="hud-skel">
      {Array.from({ length: lines }, (_, index) => (
        <span
          key={index}
          className="hud-skel__line"
          style={{ width: LINE_WIDTHS[index % LINE_WIDTHS.length] }}
          aria-hidden="true"
        />
      ))}
      <span className="sr-only">Yükleniyor…</span>
    </span>
  )
}
