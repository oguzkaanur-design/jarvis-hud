/** Long-edge limit for uploaded photos (about A4 at 250 dpi). */
export const IMAGE_MAX_EDGE = 2000

export function fitDimensions(
  width: number,
  height: number,
  max = IMAGE_MAX_EDGE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 }
  const scale = Math.min(1, max / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function webpName(name: string): string {
  const base = name.trim() || 'gorsel'
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  return `${stem || 'gorsel'}.webp`
}
