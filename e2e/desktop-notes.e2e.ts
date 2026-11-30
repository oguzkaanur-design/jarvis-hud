import { expect, test, type Page } from '@playwright/test'
import {
  hasSecondAccount,
  newNote,
  signIn,
  signInSecondAccount,
  typeBody,
  usingMock,
} from './support'

/**
 * The Windows shell's desktop notes board is the same app on `?widget=1`: the
 * pinned notes first, then the most recently edited ones, as cards. The board
 * runs in an ordinary browser tab here, so a card click goes through the web
 * fallback (`window.open`) rather than the shell's IPC bridge; the ordering and
 * empty state are the board's own.
 */

const board = (page: Page) => page.locator('.notes-widget')
const cards = (page: Page) => page.locator('.note-widget')
const cardTitles = (page: Page) => page.locator('.note-widget__title')
const titleField = (page: Page) =>
  page.locator('input[placeholder="Başlıksız not"]')

/** The board is its own route, so it reads the account's device cache. */
async function openBoard(page: Page): Promise<void> {
  await page.goto('/?widget=1')
  await expect(board(page)).toBeVisible()
}

test('sabit notlar önce gelir ve karta tıklamak notu açar', async ({ page }) => {
  await signIn(page)
  const stamp = Date.now().toString(36)
  const pinnedTitle = `Sabit kart ${stamp}`
  const plainTitle = `Yeni kart ${stamp}`

  // The pinned note is written first, so a plain “newest first” sort would put
  // the other note above it; only the pin can bring it to the front.
  await newNote(page)
  await titleField(page).fill(pinnedTitle)
  await typeBody(page, 'Panonun ilk kartı bu olmalı.')
  await page.locator('button[title="Sabitle"]').first().click()
  await expect(
    page.locator('button[title="Sabitlemeyi kaldır"]').first(),
  ).toBeVisible()

  await newNote(page)
  await titleField(page).fill(plainTitle)
  await typeBody(page, 'Sabit olmadığı için sabit karttan sonra gelir.')

  await openBoard(page)
  await expect(cards(page).first()).toBeVisible()

  const titles = (await cardTitles(page).allInnerTexts()).map((text) =>
    text.trim(),
  )
  const pinnedIndex = titles.indexOf(pinnedTitle)
  const plainIndex = titles.indexOf(plainTitle)
  expect(pinnedIndex).toBeGreaterThanOrEqual(0)
  expect(plainIndex).toBeGreaterThan(pinnedIndex)

  // Every card above the first unpinned one carries the pin marker.
  const pinnedFlags = await cards(page).evaluateAll((nodes) =>
    nodes.map((node) => Boolean(node.querySelector('.note-widget__pin'))),
  )
  const firstPlain = pinnedFlags.indexOf(false)
  expect(firstPlain).toBeGreaterThan(pinnedIndex)
  expect(pinnedFlags.slice(firstPlain)).not.toContain(true)

  // Clicking a card opens that note in the main window's editor.
  const openedPromise = page.context().waitForEvent('page')
  await cards(page).filter({ hasText: pinnedTitle }).click()
  const opened = await openedPromise
  await opened.waitForLoadState('domcontentloaded')
  await expect(titleField(opened)).toHaveValue(pinnedTitle)
  await expect(opened.locator('[aria-label="Not metni"]')).toContainText(
    'Panonun ilk kartı bu olmalı.',
  )
})

/**
 * The board shows “Sabitlediğin notlar burada görünür…” only for an account
 * without any live note. The mock account and the dedicated second account are
 * the two clear accounts the suite already relies on; a shared primary account
 * carries notes from earlier runs, so the check is skipped there instead of
 * asserting something it cannot guarantee.
 */
test('boş hesapta pano boş durum mesajını gösterir', async ({ browser }) => {
  test.skip(
    !usingMock && !hasSecondAccount,
    'Boş pano kontrolü notsuz bir hesap ister: E2E_EMAIL_2 ve E2E_PASSWORD_2 tanımla.',
  )

  const context = await browser.newContext()
  const page = await context.newPage()
  if (usingMock) await signIn(page)
  else await signInSecondAccount(page)

  await openBoard(page)
  await expect(cards(page)).toHaveCount(0)
  await expect(page.locator('.notes-widget__empty')).toContainText(
    'Sabitlediğin notlar burada görünür',
  )
  await context.close()
})
