/**
 * Photos from phones are often 4–10 MB, which costs upload data, R2 storage
 * and print time. Raster images are drawn to a canvas at a sane print size and
 * re-encoded as WebP; anything the browser cannot decode is uploaded as-is.
 */
import { fitDimensions, webpName } from '../shared/imageSizing'

const QUALITY = 0.82
const PROCESSED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif'])

export type OptimizedImage = { file: File; optimized: boolean }

export async function optimizeImage(file: File): Promise<OptimizedImage> {
  if (!PROCESSED.has(file.type) || typeof document === 'undefined') {
    return { file, optimized: false }
  }
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      bitmap = null
    }
  }
  if (!bitmap) return { file, optimized: false }

  const fit = fitDimensions(bitmap.width, bitmap.height)
  const resized = fit.width !== bitmap.width || fit.height !== bitmap.height
  const canvas = document.createElement('canvas')
  canvas.width = fit.width
  canvas.height = fit.height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close?.()
    return { file, optimized: false }
  }
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, fit.width, fit.height)
  bitmap.close?.()

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/webp', QUALITY)
  })
  if (!blob || blob.type !== 'image/webp') return { file, optimized: false }
  if (!resized && blob.size >= file.size) return { file, optimized: false }

  return {
    file: new File([blob], webpName(file.name), {
      type: 'image/webp',
      lastModified: Date.now(),
    }),
    optimized: true,
  }
}
