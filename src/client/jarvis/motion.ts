/**
 * Jarvis motion layer.
 *
 * Three jobs, all additive — nothing here touches notes, Supabase or routing:
 *   1. Lenis gives the window a smooth, weighted scroll on pointer devices.
 *      Touch devices keep their native scroll: it is smoother and cheaper.
 *   2. GSAP makes the primary buttons magnetic.
 *   3. A slow pointer parallax keeps the aurora alive, only while the pointer
 *      is actually moving.
 *
 * Everything is skipped when the visitor asks for reduced motion, and all
 * hover-only effects are skipped on touch devices.
 */
import { useEffect } from 'react'
import Lenis from 'lenis'
import gsap from 'gsap'

/** Buttons that lean towards the cursor. Kept to primary actions on purpose. */
const MAGNETIC =
  'button.new-note, button.primary, button.quick-capture, a.jv-mod, button.jv-mod--on, .jv-cta, .jv-tile, .landing__card .primary'

/** Surfaces that always keep native scrolling, whatever their overflow is. */
const NATIVE_SCROLL =
  '.note-list, .markdown, .sheet, .menu, textarea, input, select, [data-lenis-prevent]'

/**
 * A pane that can actually scroll must not be swallowed by Lenis: the notes
 * list and the editor are the app, and window scrolling is the exception here.
 * The check runs per wheel event only, so it stays cheap.
 */
function scrollableAncestor(node: HTMLElement): boolean {
  let element: HTMLElement | null = node
  while (element && element !== document.body) {
    const overflow = getComputedStyle(element).overflowY
    if (
      (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') &&
      element.scrollHeight > element.clientHeight + 1
    )
      return true
    element = element.parentElement
  }
  return false
}

export function useJarvisMotion(): void {
  useEffect(() => {
    const root = document.documentElement
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const canHover = window.matchMedia('(hover: hover)').matches
    const cleanups: Array<() => void> = []

    /* ------------------------------- aurora -------------------------------- */
    // Touch devices have no cursor parallax. Keeping a 144 Hz style-write loop
    // alive there only competes with scrolling, so it never starts at all.
    if (!reduce && canHover) {
      let targetX = 0
      let targetY = 0
      let x = 0
      let y = 0
      let frame = 0
      let running = false

      const tick = () => {
        const dx = targetX - x
        const dy = targetY - y
        x += dx * 0.05
        y += dy * 0.05
        root.style.setProperty('--jv-px', x.toFixed(3))
        root.style.setProperty('--jv-py', y.toFixed(3))

        // Rest once the parallax has caught up instead of writing CSS variables
        // to the document every frame forever.
        if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
          running = false
          return
        }
        frame = window.requestAnimationFrame(tick)
      }

      const start = () => {
        if (running) return
        running = true
        frame = window.requestAnimationFrame(tick)
      }

      const onPointer = (event: PointerEvent) => {
        targetX = (event.clientX / window.innerWidth - 0.5) * 2
        targetY = (event.clientY / window.innerHeight - 0.5) * 2
        // Spotlight that travels with the cursor across the whole canvas.
        root.style.setProperty('--jv-cx', `${event.clientX}px`)
        root.style.setProperty('--jv-cy', `${event.clientY}px`)
        start()
      }

      window.addEventListener('pointermove', onPointer, { passive: true })
      cleanups.push(() => {
        window.removeEventListener('pointermove', onPointer)
        window.cancelAnimationFrame(frame)
      })
    }

    /* ------------------------------ magnetic ------------------------------- */
    if (!reduce && canHover) {
      const bound = new WeakSet<Element>()
      const bind = (element: Element) => {
        if (bound.has(element)) return
        bound.add(element)
        const node = element as HTMLElement
        const onMove = (event: PointerEvent) => {
          const box = node.getBoundingClientRect()
          const dx = ((event.clientX - (box.left + box.width / 2)) / box.width) * 14
          const dy = ((event.clientY - (box.top + box.height / 2)) / box.height) * 10
          gsap.to(node, { x: dx, y: dy, duration: 0.4, ease: 'power3.out' })
        }
        const onLeave = () => {
          gsap.to(node, { x: 0, y: 0, duration: 0.7, ease: 'elastic.out(1, 0.45)' })
        }
        node.addEventListener('pointermove', onMove)
        node.addEventListener('pointerleave', onLeave)
        cleanups.push(() => {
          node.removeEventListener('pointermove', onMove)
          node.removeEventListener('pointerleave', onLeave)
          gsap.set(node, { clearProps: 'transform' })
        })
      }
      const scan = () => document.querySelectorAll(MAGNETIC).forEach(bind)
      scan()
      const observer = new MutationObserver(scan)
      observer.observe(document.body, { childList: true, subtree: true })
      cleanups.push(() => observer.disconnect())
    }

    /* ---------------------------- card spotlight --------------------------- */
    if (canHover) {
      const onCardMove = (event: PointerEvent) => {
        const card = (event.target as Element | null)?.closest?.(
          '.note-card, .bento-card, .hud-widget, .hud-mini, .hud-core, .hud-panel--weather',
        )
        if (!card) return
        const box = card.getBoundingClientRect()
        const style = (card as HTMLElement).style
        style.setProperty(
          '--jv-mx',
          `${(((event.clientX - box.left) / box.width) * 100).toFixed(1)}%`,
        )
        style.setProperty(
          '--jv-my',
          `${(((event.clientY - box.top) / box.height) * 100).toFixed(1)}%`,
        )
      }
      document.addEventListener('pointermove', onCardMove, { passive: true })
      cleanups.push(() => document.removeEventListener('pointermove', onCardMove))
    }

    /* -------------------------------- lenis -------------------------------- */
    // Lenis only smooths wheel scrolling (syncTouch is off). On a phone it has
    // nothing to do, so its permanent RAF loop and listeners are skipped.
    if (!reduce && canHover) {
      const lenis = new Lenis({
        duration: 1.05,
        smoothWheel: true,
        wheelMultiplier: 0.9,
        touchMultiplier: 1.4,
        prevent: (node) =>
          Boolean(node.closest?.(NATIVE_SCROLL)) || scrollableAncestor(node),
      })
      let frame = 0
      const raf = (time: number) => {
        lenis.raf(time)
        frame = window.requestAnimationFrame(raf)
      }
      frame = window.requestAnimationFrame(raf)
      cleanups.push(() => {
        window.cancelAnimationFrame(frame)
        lenis.destroy()
      })
    }

    return () => {
      cleanups.forEach((run) => run())
    }
  }, [])
}
