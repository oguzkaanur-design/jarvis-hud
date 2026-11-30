import { expect, test } from '@playwright/test'
import {
  MISSING_ACCOUNT,
  MISSING_SECOND_ACCOUNT,
  expectSaved,
  hasAccount,
  hasSecondAccount,
  newNote,
  signIn,
  signInSecondAccount,
  signOut,
  typeBody,
} from './support'

// Skipping at declaration time keeps the browser from launching at all.
test.skip(!hasAccount, MISSING_ACCOUNT)

/**
 * The manual multi-device pass: a note written on one device reaches the other
 * device of the same account, survives a reload, and a different account never
 * sees it.
 */
test('a note reaches the other device of the same account', async ({
  page,
  browser,
}) => {
  await signIn(page)
  await newNote(page)
  await page
    .locator('input[placeholder="Başlıksız not"]')
    .fill('Birinci cihazın notu')
  await typeBody(page, 'Bu not aynı hesabın ikinci cihazında görünmeli.')
  await expectSaved(page)
  await expect(page.getByText('Birinci cihazın notu').first()).toBeVisible()

  // Second device, same account: the note arrives on its own.
  const secondContext = await browser.newContext()
  const secondPage = await secondContext.newPage()
  await signIn(secondPage)
  await expect(
    secondPage.getByText('Birinci cihazın notu').first(),
  ).toBeVisible({ timeout: 25_000 })
  await secondContext.close()

  // A reload rebuilds the account from Postgres, not only from the cache.
  await page.reload()
  await expect(page.getByText('Birinci cihazın notu').first()).toBeVisible()
  await signOut(page)
})

test.describe('ikinci hesap', () => {
  test.skip(!hasSecondAccount, MISSING_SECOND_ACCOUNT)

  test('another account never sees these notes', async ({ page }) => {
    await signIn(page)
  await newNote(page)
  await page
    .locator('input[placeholder="Başlıksız not"]')
    .fill('Sadece birinci hesap')
  await typeBody(page, 'İkinci hesap bu notu görmemeli.')
  await expectSaved(page)
  await signOut(page)

    await signInSecondAccount(page)
    await expect(page.getByText('Sadece birinci hesap')).toHaveCount(0)
    await expect(page.getByText(/Burada henüz not yok/).first()).toBeVisible()
    await signOut(page)
  })
})
