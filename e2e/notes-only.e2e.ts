import { expect, test } from '@playwright/test'
import {
  MISSING_ACCOUNT,
  hasAccount,
  newNote,
  noteBody,
  signIn,
  typeBody,
  usingMock,
} from './support'

/**
 * The notes-only Android app is the same site opened with `?app=notes`. That
 * mode is "sadece notlar": the Jarvis dock (home, search, calendar, finance,
 * shopping, Drive) is not rendered at all, the list is home, and writing a note
 * still works. This test is what keeps the two apps apart.
 */
test.skip(!hasAccount && !usingMock, MISSING_ACCOUNT)

test('sadece-notlar modu Jarvis modüllerini göstermez', async ({ page }) => {
  await signIn(page, undefined, '/?app=notes')

  await expect(
    page.getByRole('navigation', { name: 'Jarvis navigasyonu' }),
  ).toHaveCount(0)
  // The rail's "Jarvis panosu" shortcut is the other way into the HUD.
  await expect(
    page.getByRole('button', { name: 'Jarvis panosu', exact: true }),
  ).toHaveCount(0)
  for (const label of ['Komuta', 'Ara', 'Takvim', 'Finans', 'Alışveriş', 'Drive']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(
      0,
    )
  }
  await expect(page.locator('.welcome')).toBeVisible()

  // Notes are the app: creating and writing one still works.
  await newNote(page)
  await typeBody(page, 'Sadece notlar uygulaması')
  await expect(noteBody(page)).toContainText('Sadece notlar uygulaması')
})
