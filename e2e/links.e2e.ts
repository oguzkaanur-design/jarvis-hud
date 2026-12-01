import { expect, test } from '@playwright/test'
import {
  MISSING_ACCOUNT,
  hasAccount,
  newNote,
  noteBody,
  signIn,
  usingMock,
} from './support'

// The click behaviour is entirely client-side, so the local GoTrue/REST
// stand-in is enough: no test account is needed to lock it down.
test.skip(!hasAccount && !usingMock, MISSING_ACCOUNT)

/** Resolves with the popup the page opens, or null when nothing opens. */
const popupWithin = (page: import('@playwright/test').Page, ms = 1_500) =>
  page.waitForEvent('popup', { timeout: ms }).catch(() => null)

/**
 * A link in the note body follows a plain click and stays put while its words
 * are being selected. Selecting a link is how a note gets edited, so a drag
 * that ends on the address must never open a new tab.
 */
test('bağlantıya düz tıklama açar, sürükleyerek seçmek açmaz', async ({
  page,
  context,
}) => {
  // No outbound request: the popup's address is what the test looks at.
  await context.route('https://ornek.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }),
  )

  await signIn(page)
  await newNote(page)
  await page.locator('input[placeholder="Başlıksız not"]').fill('Bağlantı testi')

  const body = noteBody(page)
  await body.click()
  await page.keyboard.type('Adres https://ornek.com/yol')
  // The space ends the address; the editor turns it into a link right there.
  await page.keyboard.type(' ')

  const link = body.locator('a[href="https://ornek.com/yol"]')
  await expect(link).toHaveCount(1)

  // A plain click follows the address in a new tab.
  const clicked = popupWithin(page)
  await link.click()
  const popup = await clicked
  expect(popup).not.toBeNull()
  await popup!.waitForLoadState('domcontentloaded')
  expect(popup!.url()).toBe('https://ornek.com/yol')
  await popup!.close()

  // Dragging across the link selects its words and opens nothing.
  const box = await link.boundingBox()
  expect(box).not.toBeNull()
  const middle = box!.y + box!.height / 2
  const dragged = popupWithin(page)
  await page.mouse.move(box!.x + 2, middle)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width - 2, middle, { steps: 8 })
  await page.mouse.up()

  const selected = await page.evaluate(
    () => window.getSelection()?.toString() ?? '',
  )
  expect(selected.trim().length).toBeGreaterThan(0)
  expect(await dragged).toBeNull()

  // The words are still a link and still in the note.
  await expect(link).toHaveCount(1)
  await expect(body).toContainText('https://ornek.com/yol')
})
