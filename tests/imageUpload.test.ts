import { expect, test } from 'bun:test'
import { fitDimensions, webpName } from '../src/shared/imageSizing'

test('large images keep their aspect ratio within the long edge', () => {
  expect(fitDimensions(4000, 3000)).toEqual({ width: 2000, height: 1500 })
  expect(fitDimensions(3000, 4000)).toEqual({ width: 1500, height: 2000 })
  expect(fitDimensions(2400, 800)).toEqual({ width: 2000, height: 667 })
})

test('small images are not upscaled and degenerate sizes stay positive', () => {
  expect(fitDimensions(800, 600)).toEqual({ width: 800, height: 600 })
  expect(fitDimensions(0, 0)).toEqual({ width: 1, height: 1 })
})

test('the uploaded name becomes a .webp filename', () => {
  expect(webpName('IMG_2043.JPG')).toBe('IMG_2043.webp')
  expect(webpName('tatil.final.png')).toBe('tatil.final.webp')
  expect(webpName('foto')).toBe('foto.webp')
  expect(webpName('   ')).toBe('gorsel.webp')
})
