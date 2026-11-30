#!/usr/bin/env node
/**
 * Generates the PWA icons (192, 512 and a maskable 512) as PNGs without any
 * image dependency. Same visual language as the Android launcher icon:
 * green card with a cream page and three rule lines.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import zlib from 'node:zlib'

const table = (() => {
  const values = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    values[n] = c
  }
  return values
})()

function crc32(buffer) {
  let crc = -1
  for (const byte of buffer) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const name = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])))
  return Buffer.concat([length, name, data, crc])
}

function encodePng(size, pixels) {
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const BG = [47, 93, 80]
const PAGE = [243, 239, 231]
const LINE = [47, 93, 80]

/**
 * @param {number} size
 * @param {{ maskable?: boolean }} options
 */
function draw(size, { maskable = false } = {}) {
  const pixels = Buffer.alloc(size * size * 4)
  const set = (x, y, [r, g, b]) => {
    const at = (y * size + x) * 4
    pixels[at] = r
    pixels[at + 1] = g
    pixels[at + 2] = b
    pixels[at + 3] = 255
  }

  if (maskable) {
    // Maskable icons are cropped by the launcher, so keep the card full bleed
    // and pull the page into the central safe zone.
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) set(x, y, BG)
    }
  } else {
    const radius = size * 0.2
    const inside = (x, y) => {
      const cx = Math.min(Math.max(x, radius), size - radius)
      const cy = Math.min(Math.max(y, radius), size - radius)
      return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
    }
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        set(x, y, inside(x + 0.5, y + 0.5) ? BG : [242, 238, 230])
      }
    }
  }

  const inset = maskable ? 0.31 : 0.26
  const left = Math.round(size * inset)
  const right = Math.round(size * (1 - inset))
  const top = Math.round(size * (maskable ? 0.27 : 0.2))
  const bottom = Math.round(size * (maskable ? 0.73 : 0.8))
  const corner = size * 0.05
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const cx = Math.min(Math.max(x, left + corner), right - corner)
      const cy = Math.min(Math.max(y, top + corner), bottom - corner)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= corner ** 2) set(x, y, PAGE)
    }
  }

  const lines = [0.4, 0.5, 0.6]
  const thickness = Math.max(2, Math.round(size * 0.035))
  for (const ratio of lines) {
    const y0 = Math.round(size * ratio)
    const x0 = Math.round(size * (inset + 0.08))
    const width = Math.round(size * (ratio === 0.6 ? 0.18 : 0.28))
    for (let y = y0; y < y0 + thickness; y += 1) {
      for (let x = x0; x < x0 + width; x += 1) set(x, y, LINE)
    }
  }
  return pixels
}

const out = join(process.cwd(), 'public', 'icons')
mkdirSync(out, { recursive: true })

for (const [file, size, maskable] of [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
]) {
  writeFileSync(join(out, file), encodePng(size, draw(size, { maskable })))
  console.log(`${file} (${size}px${maskable ? ', maskable' : ''})`)
}
