import { expect, test } from '@playwright/test'
import {
  MISSING_ACCOUNT,
  expectSaved,
  fetchBlocks,
  hasAccount,
  newNote,
  noteBody,
  signIn,
} from './support'

test.skip(!hasAccount, MISSING_ACCOUNT)

/**
 * The manual block pass: heading + bold text saved as a reusable block, reopened
 * as a new note with its markup intact, and visible on another device.
 */
test('a block keeps its formatting and syncs to another device', async ({
  page,
  browser,
}) => {
  await signIn(page)
  await newNote(page)
  await page.locator('input[placeholder="Başlıksız not"]').fill('Blok kaynağı')

  // The raw Markdown view (in the ⋯ menu) is the deterministic way to format.
  const more = page.locator('button[title="Diğer işlemler"]').first()
  await more.click()
  await page.getByRole('button', { name: /Markdown kaynağı/ }).click()
  await page
    .getByRole('textbox', { name: 'Markdown kaynağı' })
    .fill('## Bölüm başlığı\n\n**kalın satır**')
  await more.click()
  await page
    .getByRole('button', { name: /Markdown kaynağı · açık/ })
    .click()
  await expectSaved(page)

  const body = noteBody(page)
  await expect(body.locator('h2', { hasText: 'Bölüm başlığı' })).toBeVisible()

  await body.click()
  await page.keyboard.press('Control+A')
  await page.locator('button[title="Diğer işlemler"]').first().click()
  await page.getByRole('button', { name: /Bloğu kaydet/ }).click()
  await expect(page.getByText(/Blok kaydedildi/).first()).toBeVisible()

  // The library lists it; picking it opens a new note with the same content.
  await page.locator('.list-pane__new').first().click()
  await expect(page.getByText('Bloklarım').first()).toBeVisible()
  const block = page
    .locator('.new-menu__block')
    .filter({ hasText: 'Bölüm başlığı' })
    .first()
  await expect(block).toBeVisible()

  // The stored block carries the heading and bold markers.
  const stored = await fetchBlocks(page)
  const source = stored.map((item) => item.text).join('\n')
  expect(source).toContain('## Bölüm başlığı')
  expect(source).toContain('**kalın satır**')

  await block.locator('.new-menu__pick').click()
  await expect(noteBody(page)).toBeVisible()
  // The first line of a block becomes the note title; the rest keeps its markup.
  await expect(page.locator('input[placeholder="Başlıksız not"]')).toHaveValue(
    'Bölüm başlığı',
  )
  await expect(
    noteBody(page).locator('strong', { hasText: 'kalın satır' }),
  ).toBeVisible()

  // Another device of the same account gets the block library too.
  const secondContext = await browser.newContext()
  const secondPage = await secondContext.newPage()
  await signIn(secondPage)
  await secondPage.locator('.list-pane__new').first().click()
  await expect(
    secondPage
      .locator('.new-menu__block')
      .filter({ hasText: 'Bölüm başlığı' })
      .first(),
  ).toBeVisible({ timeout: 25_000 })
  await secondContext.close()
})

/**
 * Same block flow, formatted with the toolbar instead of the Markdown source.
 * Each toolbar tap refocuses the editor on the next animation frame, so the
 * test waits for that focus before typing: the result no longer depends on
 * whatever selection happened to survive the click.
 */
test('a block built with the Başlık and Kalın buttons keeps its formatting', async ({
  page,
}) => {
  await signIn(page)
  await newNote(page)
  await page
    .locator('input[placeholder="Başlıksız not"]')
    .fill('Araç çubuğu bloğu')

  const body = noteBody(page)
  await body.click()

  await page.getByRole('button', { name: 'Başlık', exact: true }).click()
  await expect(body).toBeFocused()
  await page.keyboard.type('Bölüm başlığı')
  await page.keyboard.press('Enter')

  await page.keyboard.type('kalın satır')

  // Select what was just typed and let the toolbar bold it; typing into a
  // half-applied bold state races the editor's Markdown round-trip.
  await page.keyboard.press('Shift+Home')
  await page.getByRole('button', { name: 'Kalın', exact: true }).click()
  // execCommand('bold') emits <b>, the Markdown renderer emits <strong>.
  await expect(body.locator('b, strong', { hasText: 'kalın satır' })).toBeVisible()

  // The toolbar really formatted the text, not just typed it.
  await expect(body.locator('h2', { hasText: 'Bölüm başlığı' })).toBeVisible()
  await expectSaved(page)

  await body.click()
  await page.keyboard.press('Control+A')
  await page.locator('button[title="Diğer işlemler"]').first().click()
  await page.getByRole('button', { name: /Bloğu kaydet/ }).click()
  await expect(page.getByText(/Blok kaydedildi/).first()).toBeVisible()

  const stored = await fetchBlocks(page)
  const source = stored.map((item) => item.text).join('\n')
  expect(source).toContain('## Bölüm başlığı')
  expect(source).toContain('**kalın satır**')

  // Reopening it gives back the same content, with the first line as the title.
  await page.locator('.list-pane__new').first().click()
  const block = page
    .locator('.new-menu__block')
    .filter({ hasText: 'Bölüm başlığı' })
    .first()
  await expect(block).toBeVisible()
  await block.locator('.new-menu__pick').click()
  await expect(page.locator('input[placeholder="Başlıksız not"]')).toHaveValue(
    'Bölüm başlığı',
  )
  await expect(
    noteBody(page).locator('b, strong', { hasText: 'kalın satır' }),
  ).toBeVisible()
})
