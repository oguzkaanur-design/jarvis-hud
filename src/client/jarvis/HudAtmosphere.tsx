import { useEffect, useRef } from 'react'

type Sky = 'clear' | 'cloud' | 'rain' | 'snow' | 'storm'
type Rgb = [number, number, number]

type Palette = {
  accent: Rgb
  gold: Rgb
  dark: boolean
}

type Star = {
  x: number
  y: number
  bx: number
  by: number
  vx: number
  vy: number
  z: number
  r: number
  phase: number
  speed: number
}

type Drop = { x: number; y: number; len: number; speed: number; alpha: number }
type Flake = { x: number; y: number; r: number; speed: number; drift: number }
type Ripple = { x: number; y: number; age: number }
type Shooting = { x: number; y: number; vx: number; vy: number; age: number }

function skyFor(code: number): Sky {
  if (code >= 95) return 'storm'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain'
  if (code === 2 || code === 3 || code === 45 || code === 48) return 'cloud'
  return 'clear'
}

function parseColor(value: string): Rgb | null {
  const text = value.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hex) {
    const body = hex[1]!
    const full =
      body.length === 3
        ? body
            .split('')
            .map((part) => part + part)
            .join('')
        : body
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ]
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(text)
  if (!rgb) return null
  const parts = rgb[1]!.split(',').map((part) => Number(part.trim()))
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null
  return [parts[0]!, parts[1]!, parts[2]!]
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha})`
}

function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * amount),
    Math.round(a[1] + (b[1] - a[1]) * amount),
    Math.round(a[2] + (b[2] - a[2]) * amount),
  ]
}

function readPalette(): Palette {
  const styles = getComputedStyle(document.documentElement)
  const accent = parseColor(styles.getPropertyValue('--accent')) ?? [143, 180, 255]
  const gold = parseColor(styles.getPropertyValue('--gold')) ?? [201, 168, 106]
  const bg = parseColor(styles.getPropertyValue('--bg')) ?? [7, 10, 18]
  const luminance = (bg[0] * 0.2126 + bg[1] * 0.7152 + bg[2] * 0.0722) / 255
  return { accent, gold, dark: luminance < 0.42 }
}

function drawNebula(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  palette: Palette,
) {
  const drift = time * 0.000025
  const radius = Math.min(width, height)
  const blobs = [
    {
      x: width * (0.16 + Math.sin(drift) * 0.05),
      y: height * (0.24 + Math.cos(drift * 0.8) * 0.04),
      r: radius * 0.7,
      color: palette.accent,
      alpha: palette.dark ? 0.16 : 0.08,
    },
    {
      x: width * (0.84 + Math.cos(drift * 0.7) * 0.04),
      y: height * (0.74 + Math.sin(drift * 0.9) * 0.05),
      r: radius * 0.56,
      color: palette.gold,
      alpha: palette.dark ? 0.09 : 0.045,
    },
    {
      x: width * (0.55 + Math.sin(drift * 0.6) * 0.06),
      y: height * (0.12 + Math.cos(drift * 0.5) * 0.03),
      r: radius * 0.42,
      color: mix(palette.accent, palette.gold, 0.4),
      alpha: palette.dark ? 0.07 : 0.035,
    },
  ]

  ctx.save()
  ctx.globalCompositeOperation = palette.dark ? 'lighter' : 'source-over'
  for (const blob of blobs) {
    const gradient = ctx.createRadialGradient(
      blob.x,
      blob.y,
      0,
      blob.x,
      blob.y,
      blob.r,
    )
    gradient.addColorStop(0, rgba(blob.color, blob.alpha))
    gradient.addColorStop(0.55, rgba(blob.color, blob.alpha * 0.32))
    gradient.addColorStop(1, rgba(blob.color, 0))
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, width, height)
  }
  ctx.restore()
}

export function HudAtmosphere({
  weatherCode,
  isDay,
}: {
  weatherCode: number
  isDay: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    const touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches
    const compact = window.innerWidth < 720
    const lean = compact || touch
    const hud = document.querySelector<HTMLElement>('.hud')
    const sky = skyFor(weatherCode)
    let palette = readPalette()
    const starCount =
      sky === 'clear'
        ? lean
          ? 58
          : 108
        : sky === 'cloud'
          ? lean
            ? 42
            : 76
          : lean
            ? 34
            : 62
    // Ambient decoration at 30 fps on phones and 45 fps elsewhere. A 120/144 Hz
    // canvas adds fill-rate for no visible benefit while the HUD scrolls.
    const frameMs = 1000 / (lean ? 30 : 45)
    const maxDpr = lean ? 1.5 : 2

    let width = 0
    let height = 0
    let dpr = 1
    let frame = 0
    let last = 0
    let lastPaint = 0
    let stars: Star[] = []
    let drops: Drop[] = []
    let flakes: Flake[] = []
    let ripples: Ripple[] = []
    let shooting: Shooting | null = null
    let nextShooting = performance.now() + 7000 + Math.random() * 7000
    const pointer = { x: -9999, y: -9999, active: false }

    const seed = () => {
      stars = Array.from({ length: starCount }, () => {
        const x = Math.random() * width
        const y = Math.random() * height
        const z = 0.2 + Math.random() * 0.8
        return {
          x,
          y,
          bx: x,
          by: y,
          vx: (Math.random() - 0.5) * 0.045 * z,
          vy: (Math.random() - 0.5) * 0.035 * z,
          z,
          r: 0.35 + z * 1.25,
          phase: Math.random() * Math.PI * 2,
          speed: 0.45 + Math.random() * 1.5,
        }
      })

      drops =
        sky === 'rain' || sky === 'storm'
          ? Array.from({ length: lean ? 28 : 52 }, () => ({
              x: Math.random() * width,
              y: Math.random() * height,
              len: 8 + Math.random() * 16,
              speed: 4 + Math.random() * 7,
              alpha: 0.08 + Math.random() * 0.16,
            }))
          : []

      flakes =
        sky === 'snow'
          ? Array.from({ length: lean ? 32 : 58 }, () => ({
              x: Math.random() * width,
              y: Math.random() * height,
              r: 0.7 + Math.random() * 1.8,
              speed: 0.3 + Math.random() * 0.9,
              drift: Math.random() * Math.PI * 2,
            }))
          : []
    }

    const resize = () => {
      // Size the backing store from the canvas box, not from innerWidth:
      // scrollbars and mobile browser chrome must not push the layer sideways.
      const box = canvas.getBoundingClientRect()
      width = Math.max(1, Math.round(box.width))
      height = Math.max(1, Math.round(box.height))
      dpr = Math.min(maxDpr, window.devicePixelRatio || 1)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      seed()
    }

    // The three large radial gradients never move visibly. Paint them once per
    // resize/theme instead of rebuilding and filling the whole viewport at
    // every animation frame; each frame then only blits the cached layer.
    const nebula = document.createElement('canvas')
    const paintNebula = () => {
      nebula.width = canvas.width
      nebula.height = canvas.height
      const nebulaCtx = nebula.getContext('2d')
      if (!nebulaCtx) return
      nebulaCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawNebula(nebulaCtx, width, height, 0, palette)
    }

    const drawStill = () => {
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(nebula, 0, 0, width, height)
      for (const star of stars) {
        const ink = palette.dark ? [224, 234, 255] : [44, 66, 96]
        ctx.fillStyle = rgba(ink as Rgb, 0.38 * star.z)
        ctx.beginPath()
        ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const resizeAndDraw = () => {
      resize()
      paintNebula()
      if (reduce) drawStill()
    }

    const draw = (time: number) => {
      frame = window.requestAnimationFrame(draw)
      if (time - lastPaint < frameMs) return
      lastPaint = time
      // The HUD adds .is-scrolling from its own passive scroll listener. While
      // it is set, keep the last frame and leave the GPU to the scroll itself.
      if (hud?.classList.contains('is-scrolling')) return

      const delta = Math.min(2.5, Math.max(0.2, (time - last) / 16.67))
      last = time
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(nebula, 0, 0, width, height)

      ctx.save()
      ctx.lineWidth = 1
      for (let index = 0; index < stars.length; index += 1) {
        const star = stars[index]!
        star.bx += star.vx * delta
        star.by += star.vy * delta
        if (star.bx < -20) star.bx = width + 20
        if (star.bx > width + 20) star.bx = -20
        if (star.by < -20) star.by = height + 20
        if (star.by > height + 20) star.by = -20

        star.x += (star.bx - star.x) * 0.015 * delta
        star.y += (star.by - star.y) * 0.015 * delta

        if (pointer.active) {
          const dx = pointer.x - star.x
          const dy = pointer.y - star.y
          const distance = Math.hypot(dx, dy)
          if (distance > 8 && distance < 190) {
            const pull = (1 - distance / 190) * 0.42 * star.z
            star.x += (dx / distance) * pull * delta
            star.y += (dy / distance) * pull * delta
          }
        }

        if (index % 2 === 0) {
          for (let other = index + 1; other < stars.length; other += 2) {
            const peer = stars[other]!
            const dx = peer.x - star.x
            const dy = peer.y - star.y
            const distance = Math.hypot(dx, dy)
            if (distance > 118 || distance < 0.5) continue
            const alpha = (1 - distance / 118) * (palette.dark ? 0.14 : 0.09)
            ctx.strokeStyle = rgba(palette.accent, alpha)
            ctx.beginPath()
            ctx.moveTo(star.x, star.y)
            ctx.lineTo(peer.x, peer.y)
            ctx.stroke()
          }
        }
      }

      if (pointer.active) {
        for (const star of stars) {
          const distance = Math.hypot(pointer.x - star.x, pointer.y - star.y)
          if (distance > 150) continue
          ctx.strokeStyle = rgba(
            palette.accent,
            (1 - distance / 150) * 0.18,
          )
          ctx.beginPath()
          ctx.moveTo(pointer.x, pointer.y)
          ctx.lineTo(star.x, star.y)
          ctx.stroke()
        }
      }

      for (const star of stars) {
        const twinkle =
          0.45 + 0.55 * Math.sin(time * 0.001 * star.speed + star.phase)
        const color = star.z > 0.72
          ? palette.gold
          : palette.dark
            ? [224, 234, 255]
            : [44, 66, 96]
        ctx.fillStyle = rgba(
          color as Rgb,
          (isDay ? 0.34 : 0.62) * (0.35 + twinkle * 0.65) * star.z,
        )
        ctx.beginPath()
        ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      for (const drop of drops) {
        drop.y += drop.speed * delta
        drop.x -= 0.55 * delta
        if (drop.y > height + 24) {
          drop.y = -24
          drop.x = Math.random() * width
        }
        ctx.strokeStyle = rgba(palette.accent, drop.alpha)
        ctx.beginPath()
        ctx.moveTo(drop.x, drop.y)
        ctx.lineTo(drop.x + 2, drop.y + drop.len)
        ctx.stroke()
      }

      for (const flake of flakes) {
        flake.y += flake.speed * delta
        flake.drift += 0.012 * delta
        flake.x += Math.sin(flake.drift) * 0.22 * delta
        if (flake.y > height + 8) {
          flake.y = -8
          flake.x = Math.random() * width
        }
        const flakeColor = palette.dark ? [232, 242, 255] : [92, 120, 148]
        ctx.fillStyle = rgba(flakeColor as Rgb, isDay ? 0.32 : 0.5)
        ctx.beginPath()
        ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2)
        ctx.fill()
      }

      ripples = ripples.filter((ripple) => ripple.age < 1)
      for (const ripple of ripples) {
        ripple.age += delta * 0.012
        const radius = 8 + ripple.age * 120
        ctx.strokeStyle = rgba(palette.accent, (1 - ripple.age) * 0.24)
        ctx.beginPath()
        ctx.arc(ripple.x, ripple.y, radius, 0, Math.PI * 2)
        ctx.stroke()
      }

      if (time > nextShooting) {
        shooting = {
          x: width * (0.12 + Math.random() * 0.5),
          y: height * (0.08 + Math.random() * 0.25),
          vx: 2.4 + Math.random() * 2.6,
          vy: 1.5 + Math.random() * 1.8,
          age: 0,
        }
        nextShooting = time + 9000 + Math.random() * 10000
      }
      if (shooting) {
        shooting.age += delta * 0.016
        shooting.x += shooting.vx * delta
        shooting.y += shooting.vy * delta
        const gradient = ctx.createLinearGradient(
          shooting.x,
          shooting.y,
          shooting.x - shooting.vx * 22,
          shooting.y - shooting.vy * 22,
        )
        gradient.addColorStop(
          0,
          rgba(palette.dark ? [255, 250, 232] : [76, 96, 124], 0.75),
        )
        gradient.addColorStop(1, rgba(palette.accent, 0))
        ctx.strokeStyle = gradient
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.moveTo(shooting.x, shooting.y)
        ctx.lineTo(
          shooting.x - shooting.vx * 22,
          shooting.y - shooting.vy * 22,
        )
        ctx.stroke()
        if (shooting.age > 1 || shooting.x > width + 80) shooting = null
      }

    }

    const onMove = (event: PointerEvent) => {
      pointer.x = event.clientX
      pointer.y = event.clientY
      pointer.active = true
    }
    const onLeave = () => {
      pointer.active = false
    }
    const onDown = (event: PointerEvent) => {
      ripples.push({ x: event.clientX, y: event.clientY, age: 0 })
      if (ripples.length > 5) ripples.shift()
    }

    resizeAndDraw()
    window.addEventListener('resize', resizeAndDraw)
    const themeObserver = new MutationObserver(() => {
      palette = readPalette()
      paintNebula()
      if (reduce) drawStill()
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    if (!reduce) {
      // Touch scrolling emits pointermove events; attaching the hover trail
      // there would add main-thread work to every scroll frame.
      if (canHover) {
        window.addEventListener('pointermove', onMove, { passive: true })
        document.documentElement.addEventListener('pointerleave', onLeave)
      }
      window.addEventListener('pointerdown', onDown, { passive: true })
      frame = window.requestAnimationFrame(draw)
    }

    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', resizeAndDraw)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      themeObserver.disconnect()
    }
  }, [weatherCode, isDay])

  return (
    <div className="hud-atmosphere" aria-hidden="true">
      <canvas ref={canvasRef} className="hud-atmosphere__canvas" />
    </div>
  )
}
