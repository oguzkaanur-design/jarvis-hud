import { expect, test, type Page } from '@playwright/test'
import { expectSaved, newNote, noteBody, signIn } from './support'

/**
 * Fotoğraf not metninin parçasıdır: seçilip sürüklendiğinde imlecin olduğu
 * satıra satır içinde, boş alanda kendi paragrafına, tabloda ise kırpılmayacak
 * biçimde tablonun hemen ardına yerleşir. Her test notu Markdown kaynağıyla
 * kurar, fotoğrafı fareyle sürükler ve sonucu hem DOM'dan hem kaydedilen
 * Markdown'dan okur.
 *
 * Sürükleme tamamen istemcide çalıştığı için gerçek hesap gerekmez: hesap
 * tanımlıysa Supabase'e yazar, değilse yerel GoTrue taklidi ve yerel not
 * önbelleğiyle aynı akışı koşar.
 */

const PHOTO = '![e2e|120](/icons/icon-192.png)'

/** Opens a note whose body is exactly `markdown`, in formatted view. */
async function openNote(page: Page, markdown: string): Promise<void> {
  await signIn(page)
  await newNote(page)
  const more = page.locator('button[title="Diğer işlemler"]').first()
  await more.click()
  await page.getByRole('button', { name: /Markdown kaynağı/ }).click()
  await page.getByRole('textbox', { name: 'Markdown kaynağı' }).fill(markdown)
  await more.click()
  await page.getByRole('button', { name: /Markdown kaynağı · açık/ }).click()
  await expect(noteBody(page).locator('img')).toHaveCount(1)
  await expect(noteBody(page).locator('img')).toBeVisible()
  // Wait for the autosave round to settle; a late sync can move the note
  // under the pointer mid-drag.
  await expectSaved(page)
}

/** The body as it was saved, read through the raw Markdown view. */
async function sourceOf(page: Page): Promise<string> {
  const more = page.locator('button[title="Diğer işlemler"]').first()
  await more.click()
  await page.getByRole('button', { name: /Markdown kaynağı/ }).click()
  const source = page.getByRole('textbox', { name: 'Markdown kaynağı' })
  await expect(source).toBeVisible()
  return source.inputValue()
}

/** Taps the photo once so the next pointer drag moves it, not the note. */
async function selectPhoto(page: Page): Promise<void> {
  const photo = noteBody(page).locator('img').first()
  await photo.click()
  await expect(photo).toHaveClass(/img--selected/)
}

/** A point on the caret just after `after` in the first paragraph. */
async function caretAfter(
  page: Page,
  after: string,
): Promise<{ x: number; y: number }> {
  return page.evaluate((needle) => {
    const paragraph = document.querySelector('[aria-label="Not metni"] p')
    const text = paragraph?.firstChild
    if (!text || text.nodeType !== Node.TEXT_NODE)
      throw new Error('İlk paragrafın metni bulunamadı.')
    const at = (text.textContent ?? '').indexOf(needle)
    if (at < 0) throw new Error(`“${needle}” ilk paragrafta yok.`)
    const range = document.createRange()
    range.setStart(text, at + needle.length)
    range.collapse(true)
    const rect = range.getClientRects()[0]
    if (!rect) throw new Error('İmleç dikdörtgeni bulunamadı.')
    return { x: rect.left, y: rect.top + rect.height / 2 }
  }, after)
}

/** Drags the selected photo to a page point and releases it there. */
async function dragPhoto(
  page: Page,
  point: { x: number; y: number },
): Promise<void> {
  const photo = noteBody(page).locator('img').first()
  const box = await photo.boundingBox()
  if (!box) throw new Error('Fotoğraf görünmüyor.')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(point.x, point.y, { steps: 8 })
  await page.mouse.up()
}

test('satıra bırakılan fotoğraf metnin arasına girer', async ({ page }) => {
  await openNote(page, `Alfa beta gamma\n\nSon satır\n\n${PHOTO}`)
  await selectPhoto(page)
  await dragPhoto(page, await caretAfter(page, 'Alfa beta '))

  // The photo joins the line instead of splitting the paragraph.
  const blocks = noteBody(page).locator(':scope > p')
  await expect(blocks).toHaveCount(2)
  const first = blocks.first()
  await expect(first.locator('img')).toHaveCount(1)
  await expect(first).toHaveText('Alfa beta gamma')

  // Markdown keeps it inside the same paragraph, between the words.
  const markdown = await sourceOf(page)
  expect(markdown).toContain(`Alfa beta ${PHOTO}gamma`)
  expect(markdown).not.toContain(`\n\n${PHOTO}`)
})

test('boş alana bırakılan fotoğraf kendi paragrafını açar', async ({ page }) => {
  await openNote(page, `${PHOTO}\n\nİlk satır`)
  await selectPhoto(page)
  const frame = await noteBody(page).boundingBox()
  if (!frame) throw new Error('Editör görünmüyor.')
  // Below the last line, inside the editor's empty padding.
  await dragPhoto(page, { x: frame.x + 40, y: frame.y + frame.height - 12 })

  const first = noteBody(page).locator('p').first()
  await expect(first).toHaveText('İlk satır')
  await expect(first.locator('img')).toHaveCount(0)
  const last = noteBody(page).locator('p').last()
  await expect(last.locator('img')).toHaveCount(1)
  await expect(last).toHaveText('')

  const markdown = await sourceOf(page)
  expect(markdown).toBe(`İlk satır\n\n${PHOTO}`)
})

test('tabloya bırakılan fotoğraf tablonun ardına yerleşir', async ({ page }) => {
  await openNote(
    page,
    `| Başlık | Değer |\n| --- | --- |\n| Hücre | 42 |\n\nAlt metin\n\n${PHOTO}`,
  )
  await selectPhoto(page)
  const cell = noteBody(page).locator('td', { hasText: '42' }).first()
  const box = await cell.boundingBox()
  if (!box) throw new Error('Tablo hücresi görünmüyor.')
  await dragPhoto(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 })

  // A photo inside a cell would be clipped (and dropped by the serializer),
  // so it is written right after the whole table instead.
  await expect(noteBody(page).locator('.table-wrap img')).toHaveCount(0)
  await expect(noteBody(page).locator('.table-wrap + p img')).toHaveCount(1)
  await expect(noteBody(page).locator('.table-wrap + p + p')).toHaveText(
    'Alt metin',
  )

  const markdown = await sourceOf(page)
  expect(markdown).toContain(`| Hücre | 42 |\n\n${PHOTO}\n\nAlt metin`)
})
