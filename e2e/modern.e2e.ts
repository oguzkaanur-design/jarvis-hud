import { expect, test, type Page } from '@playwright/test'
import {
  expectSaved,
  newNote,
  signIn,
  typeBody,
} from './support'

/**
 * The second notes interface.
 *
 * Classic is the default and keeps its own shell; these tests drive the real
 * Settings choice, then use the same note store through the Modern library,
 * page index and grouped editor. Screenshots are written to `design-shots/`
 * so the composition can be reviewed afterwards.
 */

const SHOTS = 'design-shots'

/**
 * Signs in and lets the first preference read settle. Preferences are read and
 * written inside the client (`api.ts`) rather than through a network route, so
 * the only observable signal is the app itself.
 */
async function start(page: Page): Promise<void> {
  await signIn(page, undefined, '/?app=notes')
  await page.waitForTimeout(800)
}

async function openSettings(page: Page): Promise<void> {
  // A closed drawer is only translated off-screen; its controls are still
  // "visible" to Playwright but inert, so the menu has to open first.
  const rail = page.locator('.rail').first()
  if (
    (await rail.count()) === 0 ||
    (await rail.getAttribute('aria-hidden')) === 'true'
  ) {
    // A full-screen phone editor has no menu button; its "Kitaplık" control
    // opens the same drawer.
    const menu = page.getByRole('button', { name: 'Menü', exact: true })
    if (await menu.isVisible().catch(() => false)) await menu.click()
    else
      await page
        .getByRole('button', { name: 'Kitaplık', exact: true })
        .click()
    await expect(rail).not.toHaveAttribute('aria-hidden', 'true')
  }
  const account = page
    .locator('.m-library__account .link, .rail__account .link')
    .first()
  await account.click()
  await expect(page.getByRole('dialog', { name: 'Ayarlar' })).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page
    .locator('.modal__head')
    .getByRole('button', { name: 'Kapat' })
    .click()
  await expect(page.getByRole('dialog', { name: 'Ayarlar' })).toBeHidden()
}

async function chooseDesign(
  page: Page,
  design: 'classic' | 'modern',
): Promise<void> {
  const current = await page
    .locator('.app')
    .evaluate((app, id) => app.classList.contains(`app--${id}`), design)
  if (current) return
  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: 'Ayarlar' })
  await dialog.locator(`[data-design-option="${design}"]`).click()
  await expect(page.locator('.app')).toHaveClass(new RegExp(`app--${design}`))
  await closeSettings(page)
  // On a phone the settings were reached through the drawer; leave it closed so
  // the list underneath is clickable again.
  await closeDrawer(page)
}

async function closeDrawer(page: Page): Promise<void> {
  const close = page.locator('.m-library__close, .rail__close').first()
  if (await close.isVisible().catch(() => false)) await close.click()
}

async function chooseTheme(page: Page, name: string): Promise<void> {
  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: 'Ayarlar' })
  await dialog
    .locator('.theme-card')
    .filter({ hasText: name })
    .first()
    .click()
  await closeSettings(page)
  await closeDrawer(page)
  await page.waitForTimeout(250)
}

async function createNotebook(page: Page, name: string): Promise<void> {
  await page
    .locator('.m-library__label')
    .getByRole('button', { name: 'Yeni defter' })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Defter adı').fill(name)
  await dialog.getByRole('button', { name: 'Kaydet' }).click()
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
}

async function makeNote(
  page: Page,
  options: { title: string; body: string; folder?: string; pin?: boolean },
): Promise<void> {
  await newNote(page)
  await page.getByPlaceholder('Başlıksız not').fill(options.title)
  if (options.folder) await page.locator('.folder-input').fill(options.folder)
  await typeBody(page, options.body)
  if (options.pin)
    await page.getByRole('button', { name: 'Sabitle', exact: true }).click()
  await expectSaved(page)
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test('modern seçimi anında uygulanır, yenilemede ve hesapta korunur', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)

  // A device without the preference still reads Classic, exactly as before.
  await expect(page.locator('.app')).toHaveClass(/app--classic/)
  await expect(page.locator('.rail__brand')).toBeVisible()

  await openSettings(page)
  const dialog = page.getByRole('dialog', { name: 'Ayarlar' })
  await expect(dialog.getByText('Not defteri tasarımı')).toBeVisible()
  await expect(dialog.locator('.design-card')).toHaveCount(2)
  await expect(
    dialog.locator('[data-design-option="classic"]'),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(
    dialog.locator('.design-card__preview--modern'),
  ).toBeVisible()

  await dialog.locator('[data-design-option="modern"]').click()
  await expect(page.locator('.app')).toHaveClass(/app--modern/)
  expect(await page.locator('html').getAttribute('data-design')).toBe('modern')
  await expect(
    dialog.locator('[data-design-option="modern"]'),
  ).toHaveAttribute('aria-pressed', 'true')

  // The colour theme stays a separate choice.
  const theme = await page.locator('html').getAttribute('data-theme')
  await closeSettings(page)
  // A late preference read must not undo the choice.
  await page.waitForTimeout(1500)
  await expect(page.locator('.app')).toHaveClass(/app--modern/)
  await expect(page.locator('.m-library')).toBeAttached()

  await page.reload()
  await page.locator('.list-pane__new').first().waitFor()
  await expect(page.locator('.app')).toHaveClass(/app--modern/)
  expect(await page.locator('html').getAttribute('data-design')).toBe('modern')
  expect(await page.locator('html').getAttribute('data-theme')).toBe(theme)
  expect(
    await page.evaluate(() =>
      window.localStorage.getItem('murekkep.prefs.v1'),
    ),
  ).toContain('"notesDesign":"modern"')

  // And the user can return to the existing design at any time.
  await chooseDesign(page, 'classic')
  await expect(page.locator('.rail__brand')).toBeVisible()
  await expect(page.locator('.m-library')).toHaveCount(0)
  await page.reload()
  await page.locator('.list-pane__new').first().waitFor()
  await expect(page.locator('.app')).toHaveClass(/app--classic/)
})

test('modern kitap rafı, defter seçimi ve sayfa notları aynı veriyi kullanır', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await chooseDesign(page, 'modern')

  await page.getByRole('button', { name: 'Menü', exact: true }).click()
  const notebook = `Saha defteri ${Date.now()}`
  await createNotebook(page, notebook)
  await expect(page.locator('.m-book__spine')).toContainText(notebook)
  await expect(page.locator('.m-book__count').first()).toHaveText(/\d+/)
  await closeDrawer(page)

  // A page note lives in that notebook, is pinned and is found by search.
  const title = `Raf kontrolü ${Date.now()}`
  await makeNote(page, {
    title,
    body: 'Modern defterde sayfa gibi görünen bir not.',
    folder: notebook,
    pin: true,
  })
  await expect(page.locator('.m-sheet')).toBeVisible()
  await page.locator('.editor__back').click()

  const shelf = page.locator('.m-shelf--phone')
  await expect(shelf).toBeVisible()
  const spine = shelf.locator('.m-spine', { hasText: notebook })
  await expect(spine).toBeVisible()
  const box = await spine.boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(44)

  await spine.click()
  await expect(page.locator('.list-pane__head h2')).toHaveText(notebook)
  const pageNote = page.locator('.m-note', { hasText: title })
  await expect(pageNote).toBeVisible()
  await expect(pageNote).toHaveClass(/m-note--pinned/)
  await expect(pageNote.locator('.m-note__pin')).toBeVisible()

  const search = page.getByRole('searchbox', { name: 'Notlarda ara' })
  await search.fill(title)
  await expect(page.locator('.m-note', { hasText: title })).toBeVisible()
  await search.fill('')

  // Opening it keeps the same editor engine and save line.
  await page.locator('.m-note', { hasText: title }).click()
  await expect(page.locator('.m-sheet')).toBeVisible()
  await expect(page.locator('.editor__save')).toContainText('Otomatik kaydedildi')
  expect(await overflow(page)).toBeLessThanOrEqual(0)
})

test('modern editör gruplu araç masası, kâğıt sayfası ve dengeli üç panel kullanır', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await start(page)
  await chooseDesign(page, 'modern')

  await makeNote(page, {
    title: 'Modern masaüstü sayfası',
    body: 'Gruplu araç masası ve geniş yazma alanı.',
  })

  await expect(page.locator('.editor--modern')).toBeVisible()
  const bar = page.locator('.editor__bar')
  await expect(bar).toContainText('Metin')
  await expect(bar.locator('.m-deck__label').nth(1)).toHaveText('Sayfa')
  await expect(bar.locator('.m-deck__label').first()).toBeVisible()
  await expect(
    bar.getByRole('button', { name: 'Uzaklaştır' }),
  ).toBeVisible()

  const sheet = await page.locator('.sheet').evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      maxWidth: style.maxWidth,
      radius: style.borderTopLeftRadius,
      background: style.backgroundColor,
      paddingLeft: Number.parseFloat(style.paddingLeft),
    }
  })
  expect(sheet.maxWidth).toContain('940px')
  expect(sheet.radius).toBe('3px')
  expect(sheet.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(sheet.paddingLeft).toBeGreaterThan(30)

  const frame = await page.locator('.sheet').evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const scroll = element.parentElement!.getBoundingClientRect()
    return {
      left: Math.round(rect.left - scroll.left),
      right: Math.round(scroll.right - rect.right),
      width: Math.round(rect.width),
      scroll: Math.round(scroll.width),
    }
  })
  // The sheet sits on the desk with an even margin on both sides.
  expect(Math.abs(frame.left - frame.right), JSON.stringify(frame)).toBeLessThan(
    4,
  )
  expect(frame.width, JSON.stringify(frame)).toBeLessThan(frame.scroll)

  expect(
    await page
      .getByPlaceholder('Başlıksız not')
      .evaluate((element) => getComputedStyle(element).fontFamily),
  ).toContain('Newsreader')
  expect(
    await page
      .locator('.rich-input')
      .evaluate((element) => getComputedStyle(element).fontFamily),
  ).toContain('Inter')

  const widths = await page.evaluate(() => {
    const box = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect().width
    return {
      library: box('.m-library'),
      list: box('.list-pane'),
      pane: box('.pane'),
    }
  })
  expect(widths.library).toBeGreaterThanOrEqual(228)
  expect(widths.library).toBeLessThanOrEqual(268)
  expect(widths.list).toBeGreaterThanOrEqual(300)
  expect(widths.list).toBeLessThanOrEqual(356)
  expect(widths.pane).toBeGreaterThan(widths.list + widths.library)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
})

test('modern tasarım 320–1440 px arasında taşmaz ve dokunma hedefleri 44px', async ({
  page,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await chooseDesign(page, 'modern')
  if ((await page.locator('.m-note').count()) === 0) {
    await makeNote(page, {
      title: `Ölçü notu ${Date.now()}`,
      body: 'Duyarlı yerleşim için bir not.',
    })
    await page.locator('.editor__back').click()
  }

  for (const width of [320, 390, 430, 1024, 1440]) {
    await page.setViewportSize({ width, height: 880 })
    await page.waitForTimeout(200)
    expect(await overflow(page), `${width}px`).toBeLessThanOrEqual(1)
    await expect(page.locator('.list-pane__head h2')).toBeVisible()
  }

  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 880 })
    await page.waitForTimeout(250)
    // Measured in one frame: locator handles can go stale while the viewport
    // changes, and a stale element would hang instead of reporting a size.
    const targets = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '.m-note__open, .m-spine, .list-pane__new, .list-pane__actions .icon-btn',
        ),
      )
        .map((element) => {
          const rect = element.getBoundingClientRect()
          return {
            name: element.className,
            width: rect.width,
            height: rect.height,
          }
        })
        .filter((target) => target.width > 0 && target.height > 0),
    )
    expect(targets.length, `${width}px`).toBeGreaterThan(0)
    for (const target of targets) {
      expect(target.height, `${width}px ${target.name}`).toBeGreaterThanOrEqual(
        44,
      )
    }
    if (width === 320) {
      await page.getByRole('button', { name: 'Menü', exact: true }).click()
      const fresh = await page
        .locator('.m-library__new')
        .evaluate((element) => {
          const rect = element.getBoundingClientRect()
          return { width: rect.width, height: rect.height }
        })
      expect(fresh.width).toBeGreaterThanOrEqual(44)
      expect(fresh.height).toBeGreaterThanOrEqual(44)
      await closeDrawer(page)
    }
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.m-note__open').first().click()
  // The stage enters with a short spring; measure the settled page.
  await page.waitForTimeout(1000)
  const offenders = await page.evaluate(() =>
    Array.from(document.querySelectorAll('*'))
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.right > window.innerWidth + 1)
      .slice(0, 8)
      .map(
        ({ element }) =>
          `${element.tagName.toLowerCase()}.${String(element.className).slice(0, 40)}`,
      ),
  )
  expect(await overflow(page), offenders.join(' | ')).toBeLessThanOrEqual(0)
  const sheet = page.locator('.sheet')
  expect(await sheet.isVisible()).toBe(true)
  for (const button of await page.locator('.editor__bar .icon-btn').all()) {
    const box = await button.boundingBox()
    if (!box) continue
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  // The save line closes the page, so it is reached by scrolling, not pinned to
  // the viewport; it must still end up fully visible above the bottom edge.
  await page.locator('.editor__foot').scrollIntoViewIfNeeded()
  const foot = await page.locator('.editor__foot').boundingBox()
  expect(foot!.y + foot!.height).toBeLessThanOrEqual(845)

  // A keyboard-sized viewport keeps the writing page usable.
  await page.setViewportSize({ width: 390, height: 500 })
  await page.waitForTimeout(250)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  await expect(page.getByPlaceholder('Başlıksız not')).toBeVisible()
  expect(
    await page
      .locator('.editor__bar')
      .evaluate((bar) => bar.scrollWidth <= bar.clientWidth + 1),
  ).toBe(true)
})

test('modern tasarımda etiket, çizim, PDF, arşiv ve çöp kutusu çalışır', async ({
  page,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await start(page)
  await chooseDesign(page, 'modern')

  const title = `İşlev kontrolü ${Date.now()}`
  await makeNote(page, {
    title,
    body: 'Etiket, çizim ve arşiv aynı kayıt motorunu kullanır.',
  })

  // Tags belong to the note, not to the design.
  await page.locator('.tag-input').fill('modern')
  await page.locator('.tag-input').press('Enter')
  await expect(page.locator('.tag-chip')).toContainText('#modern')

  // Drawing opens the existing ink canvas and saves a stroke.
  await page.getByRole('button', { name: 'Çizim', exact: true }).click()
  const canvas = page.locator('.ink-canvas')
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  await page.mouse.move(box!.x + 60, box!.y + 80)
  await page.mouse.down()
  await page.mouse.move(box!.x + 160, box!.y + 130, { steps: 8 })
  await page.mouse.up()
  await page.getByRole('button', { name: 'Not', exact: true }).click()
  await expectSaved(page)

  // PDF export is the same shared pipeline; it really produces a file.
  const download = page.waitForEvent('download', { timeout: 40_000 })
  await page
    .getByRole('button', { name: 'PDF olarak dışa aktar', exact: true })
    .click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/i)

  // Archive and trash keep working from the grouped “other” menu.
  await page.getByRole('button', { name: 'Diğer işlemler' }).click()
  await page
    .locator('.menu')
    .getByRole('button', { name: 'Arşivle', exact: true })
    .click()
  await page.locator('.m-chip', { hasText: 'Arşiv' }).click()
  await expect(page.locator('.m-note', { hasText: title })).toBeVisible()

  await page.locator('.m-note', { hasText: title }).click()
  await page.getByRole('button', { name: 'Diğer işlemler' }).click()
  await page
    .locator('.menu')
    .getByRole('button', { name: 'Çöpe taşı', exact: true })
    .click()
  await page.locator('.m-chip', { hasText: 'Çöp kutusu' }).click()
  await expect(page.locator('.m-note', { hasText: title })).toBeVisible()
  await expect(
    page.locator('.m-chip', { hasText: 'Çöp kutusu' }),
  ).toContainText('1')
})

test('mobil editör tek birincil şerit ve sayfa menüsü kullanır', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await chooseDesign(page, 'modern')
  await makeNote(page, {
    title: 'Günlük düşünceler',
    body: 'Tek şerit, tek menü ve bolca yazı alanı.',
  })

  const bar = page.locator('.editor__bar')
  for (const name of [
    'Biçimlendirme paneli',
    'Notta ara',
    /^Sabitle/,
    'PDF olarak dışa aktar',
    'Odak modu',
  ]) {
    await expect(bar.getByRole('button', { name })).toBeVisible()
  }
  await expect(
    bar.getByRole('button', { name: /^Yakınlaştırma, sayfa ölçeği/ }),
  ).toBeVisible()

  // One primary rail, no permanent second row.
  await expect(bar.locator('.editor__secondary')).toBeHidden()
  const closed = await bar.boundingBox()
  expect(closed!.height).toBeLessThan(140)
  expect(
    await bar.locator('.editor__primary').evaluate(
      (rail) => rail.scrollWidth <= rail.clientWidth + 1,
    ),
  ).toBe(true)
  expect(await overflow(page)).toBeLessThanOrEqual(0)

  // The page menu holds colour, style, export, print and the rest.
  const toggle = page.getByRole('button', {
    name: 'Sayfa ve dışa aktarma araçları',
  })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const menu = page.locator('#m-bar-secondary')
  await expect(menu).toBeVisible()
  for (const name of [
    'Not rengi',
    'Sayfa stili',
    'Dışa aktar ve paylaş',
    'Yazdır',
    'Diğer işlemler',
  ]) {
    await expect(menu.getByRole('button', { name })).toBeVisible()
  }
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  await toggle.click()
  await expect(menu).toBeHidden()

  // Zoom still works, now behind its percentage chip.
  const chip = page.getByRole('button', { name: /^Yakınlaştırma, sayfa ölçeği/ })
  await chip.click()
  await page.getByRole('button', { name: 'Uzaklaştır' }).click()
  await expect(
    page.getByRole('button', { name: /sayfa ölçeği %90/ }),
  ).toBeVisible()
})

test('biçim paneli kapalı başlar, metni korur ve klavyenin üstünde kalır', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await chooseDesign(page, 'modern')
  const body = 'Biçim paneli açıkken bu cümle kaybolmamalı.'
  await makeNote(page, { title: 'Okuma notları', body })

  // The old always-on box is gone in Modern.
  await expect(page.locator('.note-tools')).toHaveCount(0)

  const open = page.getByRole('button', { name: 'Biçimlendirme paneli' })
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Biçimlendirme' })
  await expect(dialog).toBeVisible()

  // Four named sections, Metin first, instead of one wall of buttons.
  const sections = dialog.getByRole('group', { name: 'Biçim bölümleri' })
  for (const name of ['Metin', 'Ekle', 'Düzenle', 'Çizim']) {
    await expect(
      sections.getByRole('button', { name, exact: true }),
    ).toBeVisible()
  }
  await expect(
    sections.getByRole('button', { name: 'Metin', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  for (const name of [
    'Başlık',
    'Kalın',
    'İtalik',
    'Altı çizili',
    'Madde',
    'Alıntı',
    'Tablo',
  ]) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await expect(dialog.getByLabel('Yazı tipi')).toBeVisible()
  await expect(dialog.getByLabel('Punto')).toBeVisible()
  // Insert and edit actions are not in the text section.
  await expect(
    dialog.getByRole('button', { name: 'Sesle yaz', exact: true }),
  ).toBeHidden()

  await sections.getByRole('button', { name: 'Ekle', exact: true }).click()
  for (const name of ['Bağlantı', 'Not bağlantısı', 'Sesle yaz']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }
  for (const text of ['Fotoğraf', 'PDF ekle']) {
    await expect(
      dialog.locator('.format-drawer__pick', { hasText: text }),
    ).toBeVisible()
  }
  await expect(
    dialog.getByRole('button', { name: 'Kalın', exact: true }),
  ).toBeHidden()

  await sections.getByRole('button', { name: 'Düzenle', exact: true }).click()
  for (const name of ['Geri al', 'İleri al', 'Bul']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await expect(
    dialog.locator('.format-drawer__pick', { hasText: 'Fotoğraf' }),
  ).toBeHidden()

  await sections.getByRole('button', { name: 'Metin', exact: true }).click()
  // Text colour reuses the shared bar instead of a second picker.
  await dialog.getByRole('button', { name: 'Yazı rengi' }).click()
  await expect(dialog).toBeHidden()
  const colorbar = page.locator('.colorbar')
  await expect(colorbar).toBeVisible()
  await colorbar.getByRole('button', { name: 'Kapat' }).click()

  // Closing the sheet leaves the writing untouched and saved.
  await open.click()
  await expect(dialog).toBeVisible()
  await dialog
    .getByRole('button', { name: 'Biçimlendirme menüsünü kapat' })
    .click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.rich-input')).toContainText(body)
  await expectSaved(page)

  // A keyboard-sized viewport still shows the whole sheet.
  await page.setViewportSize({ width: 390, height: 500 })
  await page.waitForTimeout(250)
  await open.click()
  await expect(dialog).toBeVisible()
  const panel = await dialog.locator('.format-drawer__panel').boundingBox()
  const viewport = await page.evaluate(() => window.innerHeight)
  expect(panel!.y).toBeGreaterThanOrEqual(0)
  // Sub-pixel rounding puts the edge a couple of pixels past the reported
  // viewport; the sheet still ends on the keyboard edge, not behind it.
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(viewport + 4)
  expect(await overflow(page)).toBeLessThanOrEqual(0)

  // Çizim hands the page over to the drawing tools it names.
  await page.setViewportSize({ width: 390, height: 844 })
  await sections.getByRole('button', { name: 'Çizim', exact: true }).click()
  await expect(
    dialog.getByRole('button', { name: 'Kalem', exact: true }),
  ).toBeVisible()
  await expect(
    dialog.getByRole('button', { name: 'Başlık', exact: true }),
  ).toBeHidden()
  await dialog.getByRole('button', { name: 'Kalem', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.m-bar__ink')).toBeVisible()
  await page.getByRole('button', { name: 'Not', exact: true }).click()
  await expect(page.locator('.rich-input')).toContainText(body)
  await expectSaved(page)
})

test('çizim modu metin araçlarını çizim araçlarıyla değiştirir', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await chooseDesign(page, 'modern')
  await makeNote(page, {
    title: 'Seyahat planı',
    body: 'Çizim için ayrı bir araç masası var.',
  })

  await page.getByRole('button', { name: 'Çizim', exact: true }).click()
  const inkBar = page.locator('.m-bar__ink')
  await expect(inkBar).toBeVisible()
  for (const name of ['Kalem', 'Fosforlu', 'Silgi']) {
    await expect(inkBar.getByRole('button', { name })).toBeVisible()
  }
  await expect(inkBar.getByRole('group', { name: 'Kalem rengi' })).toBeVisible()
  expect(await inkBar.locator('.ink-colors .dot').count()).toBeGreaterThan(3)
  expect(await inkBar.locator('.segmented').count()).toBeGreaterThan(1)

  // Text tools step aside, and the canvas keeps its own tools only once.
  await expect(
    page.getByRole('button', { name: 'Biçimlendirme paneli' }),
  ).toHaveCount(0)
  await expect(page.locator('.ink .ink-tools')).toHaveCount(0)

  const canvas = page.locator('.ink-canvas')
  expect(await canvas.isVisible()).toBe(true)
  const box = await canvas.boundingBox()
  await page.mouse.move(box!.x + 50, box!.y + 90)
  await page.mouse.down()
  await page.mouse.move(box!.x + 180, box!.y + 160, { steps: 10 })
  await page.mouse.up()

  // Narrow phones keep the ink rail inside the screen.
  await page.setViewportSize({ width: 320, height: 844 })
  await page.waitForTimeout(250)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  await expect(inkBar).toBeVisible()

  await page.getByRole('button', { name: 'Not', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Biçimlendirme paneli' }),
  ).toBeVisible()
})

test('modern editör ve classic ekran görüntüleri', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await chooseDesign(page, 'modern')

  // Realistic dates and titles: no test timestamps in the frames.
  const notebook = 'Gezi defteri'
  await makeNote(page, {
    title: 'Sabah notları',
    body: 'Erken kalktım, kahveyi demledim ve günün üç işini yazdım. Öğleden sonra sahilde kısa bir yürüyüş var.',
    folder: notebook,
    pin: true,
  })
  await page.locator('.editor__back').click()
  await makeNote(page, {
    title: 'Günlük düşünceler',
    body: 'Bazı günler yavaş başlıyor. Bugün önemli olan, küçük bir adımı tamamlamak.',
  })
  await page.locator('.editor__back').click()
  await makeNote(page, {
    title: 'Seyahat planı',
    body: 'Cuma akşamı tren, cumartesi sabah müze. Yanına ince bir defter ve kalem al.',
    folder: notebook,
  })
  await page.locator('.editor__back').click()
  await makeNote(page, {
    title: 'Okuma notları',
    body: 'Uzun cümleler yerine kısa paragraflar. Kenara not almak okumayı yavaşlatıyor ama hatırlamayı artırıyor.',
  })
  await page.locator('.editor__back').click()

  // Mobile library: covers on a shelf, count on each cover.
  await page.getByRole('button', { name: 'Menü', exact: true }).click()
  await page.waitForTimeout(350)
  await page.screenshot({ path: `${SHOTS}/01-modern-mobile-library.png` })
  await closeDrawer(page)
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${SHOTS}/02-modern-mobile-list.png` })

  // The open page, then its formatting sheet.
  await page.locator('.m-note', { hasText: 'Sabah notları' }).click()
  await page.waitForTimeout(900)
  await page.screenshot({ path: `${SHOTS}/03-modern-mobile-editor.png` })

  await page.getByRole('button', { name: 'Biçimlendirme paneli' }).click()
  const format = page.getByRole('dialog', { name: 'Biçimlendirme' })
  await expect(format).toBeVisible()
  await page.waitForTimeout(350)
  await page.screenshot({ path: `${SHOTS}/04-modern-mobile-format.png` })
  await format
    .getByRole('group', { name: 'Biçim bölümleri' })
    .getByRole('button', { name: 'Ekle', exact: true })
    .click()
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${SHOTS}/04b-modern-mobile-format-insert.png` })
  await format
    .getByRole('group', { name: 'Biçim bölümleri' })
    .getByRole('button', { name: 'Çizim', exact: true })
    .click()
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${SHOTS}/04c-modern-mobile-format-draw.png` })
  await format
    .getByRole('button', { name: 'Biçimlendirme menüsünü kapat' })
    .click()

  // Drawing: same rail, ink tools, the page as canvas.
  await page.getByRole('button', { name: 'Çizim', exact: true }).click()
  const canvas = page.locator('.ink-canvas')
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  await page.mouse.move(box!.x + 40, box!.y + 120)
  await page.mouse.down()
  await page.mouse.move(box!.x + 220, box!.y + 260, { steps: 18 })
  await page.mouse.move(box!.x + 300, box!.y + 180, { steps: 12 })
  await page.mouse.up()
  await expectSaved(page)
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${SHOTS}/05-modern-mobile-ink.png` })
  await page.getByRole('button', { name: 'Not', exact: true }).click()

  // Night keeps the page dark with a warm, non-glaring accent.
  await chooseTheme(page, 'Gece')
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${SHOTS}/06-modern-night-editor.png` })

  // Desk: library, index and writing page in one frame.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${SHOTS}/07-modern-desktop-editor.png` })

  // Classic regression frames, same data, unchanged shell. A three-pane desk
  // lights no back button, so close the page from the phone width first.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await page.locator('.editor__back').click()
  await chooseTheme(page, 'Kâğıt')
  await chooseDesign(page, 'classic')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(400)
  await expect(page.locator('.note-card').first()).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/08-classic-desktop.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${SHOTS}/09-classic-mobile.png` })

  // The two designs really are separate components, not one restyled list.
  expect(await page.locator('.m-note').count()).toBe(0)
  expect(await page.locator('.note-card').count()).toBeGreaterThan(0)

  // Classic opens the same four-section sheet, in its own colours.
  await page.locator('.note-card').first().click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Biçimlendirme araçları' }).click()
  await expect(
    page.getByRole('dialog', { name: 'Biçimlendirme' }),
  ).toBeVisible()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${SHOTS}/10-classic-mobile-format.png` })
})
