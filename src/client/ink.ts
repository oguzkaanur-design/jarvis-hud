import type { InkStroke } from '../shared/types'

/** Logical page the strokes are normalised against (portrait, like a notebook page). */
export const INK_WIDTH = 1000
export const INK_HEIGHT = 1350

export function hasInk(strokes: InkStroke[] | undefined): boolean {
  return Boolean(strokes && strokes.length)
}

export function inkPointCount(strokes: InkStroke[]): number {
  return strokes.reduce((total, stroke) => total + stroke.p.length / 3, 0)
}

function applyStyle(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  scale: number,
  pressure: number,
): void {
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.strokeStyle = stroke.c
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (stroke.k === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.strokeStyle = '#000000'
  } else if (stroke.k === 'marker') {
    ctx.globalAlpha = 0.3
    ctx.globalCompositeOperation = 'multiply'
  }
  if (stroke.k === 'eraser') {
    ctx.lineWidth = Math.max(1, stroke.w * scale)
  } else {
    const clamped = Math.min(1, Math.max(0, pressure || 0.5))
    ctx.lineWidth = Math.max(0.6, stroke.w * scale * (0.35 + clamped * 0.95))
  }
}

/**
 * Paints strokes onto a canvas. `fromPoint` lets the live stroke draw only its
 * newest segment while the rest stays untouched.
 */
export function paintStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: InkStroke[],
  width: number,
  height: number,
  fromPoint = 0,
): void {
  const scale = width / INK_WIDTH
  for (const stroke of strokes) {
    const points = stroke.p
    if (points.length < 3) continue
    const start = Math.max(0, fromPoint) * 3
    for (let index = start; index + 2 < points.length; index += 3) {
      const x1 = (points[index] ?? 0) * width
      const y1 = (points[index + 1] ?? 0) * height
      const pressure = points[index + 2] ?? 0.5
      const nextX = points[index + 3]
      const nextY = points[index + 4]
      const isLast = nextX === undefined
      applyStyle(ctx, stroke, scale, pressure)
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(
        isLast ? x1 + 0.01 : (nextX ?? 0) * width,
        isLast ? y1 : (nextY ?? 0) * height,
      )
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}

export function inkToDataUrl(strokes: InkStroke[]): string {
  const canvas = document.createElement('canvas')
  canvas.width = INK_WIDTH
  canvas.height = INK_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  paintStrokes(ctx, strokes, INK_WIDTH, INK_HEIGHT)
  return canvas.toDataURL('image/png')
}

export const INK_COLORS = [
  '#1d1b18',
  '#2f5d50',
  '#1f4e8c',
  '#9a3b31',
  '#a8752a',
  '#6b4ea3',
  '#c2185b',
  '#0f7b6c',
]

export const INK_WIDTHS = [
  { label: 'İnce', value: 2 },
  { label: 'Orta', value: 4.5 },
  { label: 'Kalın', value: 8 },
]
