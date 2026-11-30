import { expect, test } from '@playwright/test'
import {
  MISSING_ACCOUNT,
  expectSaved,
  hasAccount,
  hasSecret,
  newNote,
  PNG_BYTES,
  signIn,
  typeBody,
} from './support'

test.skip(!hasAccount, MISSING_ACCOUNT)
test.skip(
  !hasSecret,
  'E2E_SUPABASE_SECRET tanımlı değil; imzalı ek adresi üretilemez.',
)

/** The manual attachment pass: pick a file in the editor, see it in the strip. */
test('an image uploads to the open note and is served back', async ({ page }) => {
  await signIn(page)
  await newNote(page)
  await page.locator('input[placeholder="Başlıksız not"]').fill('Ekli not')
  await typeBody(page, 'Ek testi için gövde.')
  await expectSaved(page)

  await page
    .locator('input[type="file"][accept*="image"]')
    .setInputFiles({ name: 'nokta.png', mimeType: 'image/png', buffer: PNG_BYTES })

  const strip = page.locator('section[aria-label="Ekler"]')
  await expect(strip).toBeVisible()
  const image = strip.locator('img').first()
  // The browser re-encodes to WebP before upload, so the name may switch.
  await expect(image).toHaveAttribute('alt', /^nokta\.(png|webp)$/)

  const src = await image.getAttribute('src')
  expect(src).toBeTruthy()
  const served = await page.request.get(src!)
  expect(served.status()).toBe(200)
  expect(served.headers()['content-type']).toContain('image/')
  expect((await served.body()).byteLength).toBeGreaterThan(0)
})
