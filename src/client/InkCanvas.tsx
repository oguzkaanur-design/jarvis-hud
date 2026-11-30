import { useCallback, useEffect, useRef } from 'react'
import type { InkStroke } from '../shared/types'
import { paintStrokes } from './ink'

type Props = {
  strokes: InkStroke[]
  onChange: (next: InkStroke[]) => void
  tool: 'pen' | 'marker' | 'eraser'
  color: string
  width: number
  penOnly: boolean
}

/**
 * Pressure-aware freehand canvas. Strokes are stored as normalised vector
 * points so they stay crisp on every screen and travel through sync.
 */
export function InkCanvas({
  strokes,
  onChange,
  tool,
  color,
  width,
  penOnly,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const current = useRef<InkStroke | null>(null)
  const size = useRef({ width: 0, height: 0 })

  const setup = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (!rect.width) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(rect.width * dpr)
    canvas.height = Math.round(rect.height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    size.current = { width: rect.width, height: rect.height }
    paintStrokes(ctx, strokes, rect.width, rect.height)
  }, [strokes])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    setup()
    const observer = new ResizeObserver(() => setup())
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [setup])

  const pointAt = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
      pressure: event.pressure > 0 ? event.pressure : 0.5,
    }
  }

  const paintTail = (stroke: InkStroke, fromPoint: number) => {
    const context = canvasRef.current?.getContext('2d')
    if (!context) return
    paintStrokes(
      context,
      [stroke],
      size.current.width,
      size.current.height,
      fromPoint,
    )
  }

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (penOnly && event.pointerType !== 'pen') return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = pointAt(event)
    const stroke: InkStroke = {
      c: color,
      w: width,
      k: tool,
      p: [point.x, point.y, point.pressure],
    }
    current.current = stroke
    paintTail(stroke, 0)
  }

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = current.current
    if (!stroke) return
    event.preventDefault()
    const point = pointAt(event)
    const previous = stroke.p.length
    stroke.p.push(point.x, point.y, point.pressure)
    paintTail(stroke, previous / 3 - 1)
  }

  const finish = () => {
    const stroke = current.current
    current.current = null
    if (!stroke || stroke.p.length < 3) return
    onChange([...strokes, stroke])
  }

  return (
    <canvas
      ref={canvasRef}
      className="ink-canvas"
      aria-label="El yazısı alanı"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
    />
  )
}
