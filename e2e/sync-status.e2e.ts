import { expect, test } from '@playwright/test'
import {
  MISSING_ACCOUNT,
  expectSaved,
  hasAccount,
  newNote,
  noteBody,
  signIn,
} from './support'

test.skip(!hasAccount, MISSING_ACCOUNT)

/**
 * The manual sync-status pass: the footer reports a saved note, turns into the
 * offline message when the connection drops, and returns after reconnecting.
 */
test('the sync status follows the connection', async ({ page, context }) => {
  await signIn(page)
  await newNote(page)
  await page.locator('input[placeholder="Başlıksız not"]').fill('Durum notu')
  await noteBody(page).click()
  await page.keyboard.type('bağlantı testi')
  await expectSaved(page)

  await context.setOffline(true)
  await noteBody(page).click()
  await page.keyboard.type(' çevrimdışı eklendi')
  await expect(page.locator('.editor__foot')).toContainText('Çevrimdışısın', {
    timeout: 25_000,
  })

  await context.setOffline(false)
  await expect(page.locator('.editor__foot')).toContainText(
    'Otomatik kaydedildi',
    { timeout: 25_000 },
  )
  // The offline text was kept and pushed once the connection returned.
  await expect(noteBody(page)).toContainText('çevrimdışı eklendi')
})
