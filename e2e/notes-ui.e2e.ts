import { expect, test } from '@playwright/test'
import { expectSaved, newNote, signIn, typeBody } from './support'

/**
 * The redesigned notes list must keep the everyday flows that the editor tests
 * do not touch: search, the notebook rail, and a phone-sized layout with no
 * sideways scroll. Runs on the local Supabase stand-in, so it needs no account.
 */
test('arama, defterler ve mobil genişlik çalışır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, undefined, '/?app=notes')

  await newNote(page)
  const title = `Tasarım kontrolü ${Date.now()}`
  await page.getByPlaceholder('Başlıksız not').fill(title)
  await typeBody(page, 'Arama ve defter akışı için yazılmış bir not.')
  await expect(page.locator('.editor__save')).toContainText(
    'Otomatik kaydedildi',
  )

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  await page.locator('.editor__back').click()

  const search = page.getByRole('searchbox', { name: 'Notlarda ara' })
  await search.fill(title)
  const card = page.locator('.note-card', { hasText: title })
  await expect(card).toBeVisible()
  // Classic cards are rounded, bordered cards with their own colour bar.
  expect(
    await card.evaluate((element) => {
      const style = getComputedStyle(element)
      return `${style.borderRadius}|${style.borderTopWidth}`
    }),
  ).toBe('13px|1px')
  await search.fill('')

  await expect(page.locator('.note-group__title').first()).toContainText(
    'Bugün',
  )
  // The running index belongs to the retired editorial skin.
  await expect(page.locator('.note-card__index').first()).toBeHidden()

  await page.getByRole('button', { name: 'Menü', exact: true }).click()
  await expect(
    page.locator('.rail__label').filter({ hasText: 'Defterler' }),
  ).toBeVisible()
  await page.getByTitle('Yeni defter').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Yeni defter')
  const notebook = `Ders defteri ${Date.now()}`
  await dialog.getByLabel('Defter adı').fill(notebook)
  await dialog.getByRole('button', { name: 'Kaydet' }).click()
  await expect(page.getByText(notebook, { exact: true })).toBeVisible()
  expect(await page.locator('.rail__tab').count()).toBeGreaterThan(0)
})

test('classic biçim paneli dört bölüme ayrılır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, undefined, '/?app=notes')

  await newNote(page)
  const body = 'Classic biçim paneli bölümlere ayrıldı, metin yerinde kalmalı.'
  await page.getByPlaceholder('Başlıksız not').fill('Hafta planı')
  await typeBody(page, body)

  const open = page.getByRole('button', { name: 'Biçimlendirme araçları' })
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Biçimlendirme' })
  await expect(dialog).toBeVisible()

  const sections = dialog.getByRole('group', { name: 'Biçim bölümleri' })
  for (const name of ['Metin', 'Ekle', 'Düzenle', 'Çizim']) {
    await expect(
      sections.getByRole('button', { name, exact: true }),
    ).toBeVisible()
  }
  for (const name of ['Başlık', 'Kalın', 'Tablo']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }
  // Type controls live in the text section, like in Modern.
  await expect(dialog.getByLabel('Yazı tipi')).toBeVisible()
  await expect(dialog.getByLabel('Punto')).toBeVisible()
  await expect(
    dialog.getByRole('button', { name: 'Yazı rengi' }),
  ).toBeVisible()
  // The always-on strip must not repeat them underneath the sheet.
  await expect(page.locator('.note-tools')).toBeHidden()
  await expect(
    dialog.getByRole('button', { name: 'Sesle yaz', exact: true }),
  ).toBeHidden()

  await sections.getByRole('button', { name: 'Ekle', exact: true }).click()
  for (const name of ['Bağlantı', 'Not bağlantısı', 'Sesle yaz']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await expect(
    dialog.getByRole('button', { name: 'Kalın', exact: true }),
  ).toBeHidden()
  await expect(dialog.getByLabel('Yazı tipi')).toBeHidden()

  await sections.getByRole('button', { name: 'Düzenle', exact: true }).click()
  for (const name of ['Geri al', 'İleri al', 'Bul']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible()
  }

  await sections.getByRole('button', { name: 'Çizim', exact: true }).click()
  await expect(
    dialog.getByRole('button', { name: 'Kalem', exact: true }),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Kalem', exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Not', exact: true }).click()

  await expect(page.locator('.rich-input')).toContainText(body)
  await expectSaved(page)
  // The strip comes back once the sheet is gone.
  await expect(page.locator('.note-tools')).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0)
})

test('notes-only giriş ekranı editoryal kapağı kullanır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?app=notes')
  await page.locator('.auth__form').waitFor()

  const auth = page.locator('.auth--murekkep')
  await expect(auth).toBeVisible()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Mürekkep' }),
  ).toBeVisible()
  expect(
    await page
      .locator('.landing__title')
      .evaluate((title) => getComputedStyle(title).fontFamily),
  ).toContain('Newsreader')
  expect(
    await page
      .locator('.landing__card')
      .evaluate((card) => getComputedStyle(card).borderRadius),
  ).toBe('0px')
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0)

  await page.setViewportSize({ width: 320, height: 735 })
  await expect(page.locator('.landing__title')).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1)

  await page.goto('/')
  await page.locator('.auth__form').waitFor()
  await expect(page.locator('.auth--murekkep')).toHaveCount(0)
})

/**
 * Pinned notes keep their ribbon and index in the archive, and opening a
 * notebook shows only that notebook's cards with its tab marked active.
 */
test('sabit not ve defter görünümü sabit şeridi korur', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, undefined, '/?app=notes')

  await newNote(page)
  const title = `Defter kontrolü ${Date.now()}`
  await page.getByPlaceholder('Başlıksız not').fill(title)
  await page.locator('.folder-input').fill('Günlük')
  await typeBody(page, 'Defter sekmesi ve sabit şeridi için yazılmış bir not.')
  await page.getByRole('button', { name: 'Sabitle', exact: true }).click()
  await expectSaved(page)
  await page.locator('.editor__back').click()

  const card = page.locator('.note-card', { hasText: title })
  await expect(card).toHaveClass(/note-card--pinned/)
  await expect(card.locator('.note-card__pin')).toContainText('Sabit')
  await expect(card.locator('.note-card__index')).toBeHidden()

  await page.getByRole('button', { name: 'Menü', exact: true }).click()
  const notebook = page
    .locator('.rail__row')
    .filter({ hasText: 'Günlük' })
    .locator('.rail__link')
  await expect(notebook).toBeVisible()
  expect(await page.locator('.rail__tab').count()).toBeGreaterThan(0)
  await notebook.click()

  await expect(page.locator('.list-pane__head h2')).toHaveText('Günlük')
  await expect(page.locator('.note-card')).toHaveCount(1)
  await expect(page.locator('.note-card')).toHaveClass(/note-card--pinned/)
  await expect(page.locator('.note-card__index')).toBeHidden()
})

/**
 * The three-pane desk must leave the page, not three narrow boxes, on a small
 * laptop. The rail and index flex down before the editor loses its toolbar.
 */
test('masaüstü üç sütun editöre geniş alan bırakır', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 800 })
  await signIn(page, undefined, '/?app=notes')

  await expect(page.locator('.app')).toHaveClass(/app--3/)
  const boxes = await page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect()
      return { width: rect.width }
    }
    return {
      rail: box('.rail'),
      list: box('.list-pane'),
      pane: box('.pane'),
    }
  })

  expect(boxes.rail.width).toBeLessThanOrEqual(240)
  expect(boxes.list.width).toBeLessThanOrEqual(320)
  expect(boxes.pane.width).toBeGreaterThanOrEqual(600)
  expect(
    await page
      .locator('.list-pane__head h2')
      .evaluate((heading) => heading.scrollWidth <= heading.clientWidth),
  ).toBe(true)
  expect(
    await page
      .locator('.list-pane__head')
      .evaluate((head) => head.scrollWidth <= head.clientWidth),
  ).toBe(true)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0)
})

/**
 * The explicit "Masaüstü" preference opts into three panes on a 1024 tablet.
 * The editor must still keep its toolbar on one line at that width.
 */
test('geniş masaüstü düzeni 1024px tablette çalışır', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await signIn(page, undefined, '/?app=notes')
  await page.evaluate(() => {
    const key = 'murekkep.prefs.v1'
    const current = JSON.parse(localStorage.getItem(key) || '{}') as Record<
      string,
      unknown
    >
    localStorage.setItem(key, JSON.stringify({ ...current, layout: 'wide' }))
  })
  await page.reload()
  await page.locator('.list-pane__new').first().waitFor()
  await expect(page.locator('.app')).toHaveClass(/app--3/)

  const paneWidth = await page
    .locator('.pane')
    .evaluate((pane) => pane.getBoundingClientRect().width)
  expect(paneWidth).toBeGreaterThanOrEqual(460)

  await newNote(page)
  expect(
    await page
      .locator('.editor__bar')
      .evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
  ).toBe(true)
  expect(
    await page
      .locator('.list-pane__head h2')
      .evaluate((heading) => heading.scrollWidth <= heading.clientWidth),
  ).toBe(true)
  expect(
    await page
      .locator('.list-pane__head')
      .evaluate((head) => head.scrollWidth <= head.clientWidth),
  ).toBe(true)
})

/**
 * A keyboard shrinks the visual viewport; the editor's top bar must not spill
 * sideways and its sticky footer must remain reachable above the keyboard.
 */
test('kısa ekranda editör üst ve alt çubuğu görünür kalır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  expect(
    await page
      .locator('.editor__bar')
      .evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
  ).toBe(true)
  const foot = await page.locator('.editor__foot').boundingBox()
  expect(foot).not.toBeNull()
  expect(foot!.y + foot!.height).toBeLessThanOrEqual(501)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0)
})

test.describe('dokunmatik telefon', () => {
  test.use({ viewport: { width: 320, height: 735 }, hasTouch: true, isMobile: true })

  test('ana kontroller dik dokunma hedefi ve taşma yok', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signIn(page, undefined, '/?app=notes')

    const size = async (selector: string) => {
      const box = await page.locator(selector).first().boundingBox()
      expect(box, selector).not.toBeNull()
      return box!
    }

    expect((await size('.list-pane__head > .icon-btn')).width).toBeGreaterThanOrEqual(44)
    expect((await size('.list-pane__new')).width).toBeGreaterThanOrEqual(44)
    for (const button of await page
      .locator('.list-pane__actions .icon-btn:visible')
      .all()) {
      const box = await button.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
    expect((await size('.search')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.sort')).height).toBeGreaterThanOrEqual(44)
    expect(
      await page
        .locator('.list-pane__head h2')
        .evaluate((heading) => heading.scrollWidth <= heading.clientWidth),
    ).toBe(true)

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)

    // A long title wraps inside the editor instead of hiding its end.
    await newNote(page)
    const longTitle = 'Eylül defteri — uzun başlık '.repeat(5).trim()
    await page.getByPlaceholder('Başlıksız not').fill(longTitle)
    const titleBox = await page.getByPlaceholder('Başlıksız not').boundingBox()
    expect(titleBox!.height).toBeGreaterThan(50)
    expect(
      await page
        .locator('.editor__bar')
        .evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
    ).toBe(true)
    // Focus mode hides the side panels a phone does not have, so its chip is
    // not drawn here; every chip that is drawn stays a full touch target.
    for (const button of await page.locator('.editor__bar .icon-btn:visible').all()) {
      const box = await button.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
    expect((await size('.editor__bar .icon-btn--text')).width).toBeGreaterThanOrEqual(44)
    await page.locator('.folder-input').fill('Mobil')
    await page.locator('.tag-input').fill('mobil')
    await page.locator('.tag-input').press('Enter')
    const tagChip = page.locator('.tag-chip').filter({ hasText: '#mobil' })
    await expect(tagChip).toBeVisible()
    expect((await size('.folder-input')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.tag-input')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.tag-chip button')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.note-tools__field select')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.note-tools__btn')).height).toBeGreaterThanOrEqual(44)
    // The page colour has its own control beside the note tools.
    const pageColorBtn = page.getByRole('button', { name: 'Sayfa rengi' })
    await expect(pageColorBtn).toBeVisible()
    expect((await pageColorBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await pageColorBtn.click()
    await expect(
      page.getByRole('group', { name: 'Sayfa rengi' }).locator('.dot'),
    ).toHaveCount(7)
    await page.getByRole('button', { name: 'Kapat', exact: true }).click()
    // Colours live in the format drawer, not in the page corner.
    await page.getByRole('button', { name: 'Biçimlendirme araçları' }).click()
    const drawer = page.getByRole('dialog', { name: 'Biçimlendirme' })
    await expect(drawer).toBeVisible()
    expect(
      (await size('.format-drawer__tint .swatch')).height,
    ).toBeGreaterThanOrEqual(44)
    expect(
      (await size('.format-drawer__tint .tint')).height,
    ).toBeGreaterThanOrEqual(44)
    await drawer
      .getByRole('button', { name: 'Biçimlendirme menüsünü kapat' })
      .click()
    await expect(drawer).toBeHidden()
    const foot = await size('.editor__foot')
    expect(foot.y + foot.height).toBeLessThanOrEqual(736)
    await page.locator('.editor__back').click()

    await page.getByRole('button', { name: 'Menü', exact: true }).click()
    await expect(page.locator('.rail')).toBeVisible()
    expect((await size('.rail__close')).width).toBeGreaterThanOrEqual(44)
    expect((await size('.rail__close')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.rail__more')).height).toBeGreaterThanOrEqual(44)
    expect((await size('.rail__more')).width).toBeGreaterThanOrEqual(44)
    expect((await size('.rail__label button')).height).toBeGreaterThanOrEqual(44)
    const railTag = await size('.rail__tags .tag')
    expect(railTag.height).toBeGreaterThanOrEqual(44)
    expect(railTag.width).toBeGreaterThanOrEqual(44)

    await page.locator('.rail__close').click()
    await expect(
      page.getByRole('button', { name: 'Menü', exact: true }),
    ).toBeFocused()
  })
})

test('not açık değilken gizlenen liste ana panelden geri getirilebilir', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, undefined, '/?app=notes')

  const list = page.locator('.list-pane')
  await page.getByRole('button', { name: 'Not listesini gizle' }).click()
  await expect(list).toBeHidden()
  await page.getByRole('button', { name: 'Notları göster' }).click()
  await expect(list).toBeVisible()
})

test('geçersiz açık not kimliğiyle odak kısayolu panelleri gizlemez', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // activeId is set but the note cannot load, so there is no editor and no
  // in-editor exit control; focus mode must stay dormant.
  await signIn(page, undefined, '/?app=notes&open=nonexistentid123')

  await page.keyboard.press('Control+Shift+E')
  await expect(page.locator('.app')).not.toHaveClass(/app--focus/)
  await expect(page.locator('.rail')).toBeVisible()
  await expect(page.locator('.list-pane')).toBeVisible()
})

test('daralan pencerede gizlenen kenar menüsü açılır ve kullanılabilir', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)

  await page.getByRole('button', { name: 'Kenar menüsünü gizle' }).click()
  await expect(page.locator('.rail')).toBeHidden()

  // Crossing the three-pane threshold must forget the dock's hidden state:
  // the drawer now owns the rail, and an inert drawer looks open but is dead.
  await page.setViewportSize({ width: 1000, height: 900 })
  await expect(page.locator('.app')).toHaveClass(/app--2/)
  await page.getByRole('button', { name: 'Menü', exact: true }).click()

  const rail = page.locator('.rail')
  await expect(rail).toBeVisible()
  await expect(rail).not.toHaveAttribute('inert')
  await expect(rail).not.toHaveAttribute('aria-hidden')

  await rail.getByRole('button', { name: /^Yapılacaklar/ }).click()
  await expect(rail).not.toHaveClass(/rail--open/)
  await expect(rail).toHaveAttribute('inert')
  await expect(rail).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('.list-pane__head h2')).toHaveText('Yapılacaklar')

  // Back on the wide desk the rail is docked again, out of the drawer state.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.app')).toHaveClass(/app--3/)
  await expect(rail).toBeVisible()
  await expect(rail).not.toHaveAttribute('inert')
  await expect(rail).not.toHaveAttribute('aria-hidden')

  // A list hidden in the two-pane layout must not reappear hidden after the
  // single-pane step: every pane-mode change owns a fresh panel state.
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.getByRole('button', { name: 'Not listesini gizle' }).click()
  await expect(page.locator('.list-pane')).toBeHidden()
  await page.setViewportSize({ width: 700, height: 900 })
  await page.setViewportSize({ width: 1000, height: 900 })
  await expect(page.locator('.list-pane')).toBeVisible()
})

test.describe('430px telefon', () => {
  test.use({ viewport: { width: 430, height: 900 }, hasTouch: true, isMobile: true })

  test('430px başlık, araç çubuğu ve dokunma hedefleri taşmaz', async ({
    page,
  }) => {
    await signIn(page, undefined, '/?app=notes')
    expect(
      await page
        .locator('.list-pane__head h2')
        .evaluate((heading) => heading.scrollWidth <= heading.clientWidth),
    ).toBe(true)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0)

    await newNote(page)
    await page
      .getByPlaceholder('Başlıksız not')
      .fill('430 pikselde editoryal başlık')
    const bar = await page
      .locator('.editor__bar')
      .evaluate((el) => el.scrollWidth <= el.clientWidth)
    expect(bar).toBe(true)
    const foot = await page.locator('.editor__foot').boundingBox()
    expect(foot).not.toBeNull()
    expect(foot!.y + foot!.height).toBeLessThanOrEqual(901)
  })

  test('not sayfası telefonda da gerçekten küçülür', async ({ page }) => {
    await signIn(page, undefined, '/?app=notes')
    await newNote(page)
    await page.waitForTimeout(400)

    const sheet = page.locator('.sheet')
    const before = await sheet.boundingBox()
    const zoom = page.locator('.editor__zoom')
    const out = zoom.getByRole('button', { name: 'Uzaklaştır' })
    for (let step = 0; step < 5; step += 1) await out.click()

    await expect(zoom.locator('.editor__zoom-value')).toHaveText('50%')
    const after = await sheet.boundingBox()
    expect(after?.width ?? 0).toBeLessThan((before?.width ?? 0) * 0.6)
    // The narrowed page still sits fully inside the phone, not clipped.
    expect(after?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect((after?.x ?? 0) + (after?.width ?? 0)).toBeLessThanOrEqual(430)
    expect(
      await page.evaluate(() =>
        window.localStorage.getItem('murekkep.editor-zoom'),
      ),
    ).toBe('0.5')

    await page.reload()
    await page.locator('.note-card').first().click()
    await expect(zoom.locator('.editor__zoom-value')).toHaveText('50%')
  })

  test('iki parmakla sayfa %50ye kadar uzaklaştırılır', async ({ page }) => {
    await signIn(page, undefined, '/?app=notes')
    await newNote(page)
    await page.waitForTimeout(400)

    const sheet = await page.locator('.sheet').boundingBox()
    const client = await page.context().newCDPSession(page)
    const y = Math.round((sheet?.y ?? 180) + 220)
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 140, y, id: 1 },
        { x: 290, y, id: 2 },
      ],
    })
    for (const [left, right] of [
      [160, 270],
      [180, 250],
      [195, 235],
    ]) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: left!, y, id: 1 },
          { x: right!, y, id: 2 },
        ],
      })
      await page.waitForTimeout(60)
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })

    await expect(page.locator('.editor__zoom-value')).toHaveText('50%')
    // Pinching the page must not hand the gesture back to the browser viewport.
    expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)
    expect(
      await page.evaluate(() =>
        window.localStorage.getItem('murekkep.editor-zoom'),
      ),
    ).toBe('0.5')

    // At 50% the paper is narrow; a pinch that starts in the desk beside it
    // must still belong to the page, not to the browser viewport.
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: 20, y, id: 1 },
        { x: 85, y, id: 2 },
      ],
    })
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: 5, y, id: 1 },
        { x: 135, y, id: 2 },
      ],
    })
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await expect(page.locator('.editor__zoom-value')).toHaveText('100%')
    expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)
  })
})

test('not sayfası %50ye kadar uzaklaştırılıp sıfırlanabilir', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  // The stage enters with a short spring; measure the settled page.
  await page.waitForTimeout(500)

  const sheet = page.locator('.sheet')
  const bar = page.locator('.editor__bar')
  const beforeSheet = await sheet.boundingBox()
  const beforeBar = await bar.boundingBox()
  const zoom = page.locator('.editor__zoom')
  const value = zoom.locator('.editor__zoom-value')
  const out = zoom.getByRole('button', { name: 'Uzaklaştır' })

  await expect(value).toHaveText('100%')
  for (let step = 0; step < 5 && (await out.isEnabled()); step += 1) {
    await out.click()
  }
  await expect(value).toHaveText('50%')
  await expect(sheet).toHaveCSS('zoom', '0.5')
  const smallSheet = await sheet.boundingBox()
  expect(smallSheet?.width ?? 0).toBeLessThan((beforeSheet?.width ?? 0) * 0.6)
  expect(smallSheet?.height ?? 0).toBeLessThan((beforeSheet?.height ?? 0) * 0.6)
  // The controls stay outside the zoomed sheet, so they remain readable.
  const afterBar = await bar.boundingBox()
  expect(afterBar?.height ?? 0).toBeCloseTo(beforeBar?.height ?? 0, 0)

  await zoom.getByRole('button', { name: 'Yakınlaştır', exact: true }).click()
  await expect(value).toHaveText('60%')
  await value.click()
  await expect(value).toHaveText('100%')
  await expect(sheet).toHaveCSS('zoom', '1')
  const resetSheet = await sheet.boundingBox()
  expect(resetSheet?.width ?? 0).toBeGreaterThan(
    (smallSheet?.width ?? 0) * 1.4,
  )

  const inButton = zoom.getByRole('button', { name: 'Yakınlaştır', exact: true })
  for (let step = 0; step < 5 && (await inButton.isEnabled()); step += 1) {
    await inButton.click()
  }
  await expect(value).toHaveText('150%')
  const wide = page.locator('.editor__scroll')
  await expect(wide).toHaveCSS('overflow-x', 'auto')
  const overflow = await wide.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth)
})

test('zoom okuma konumunu korur', async ({ page }) => {
  // A shorter desk leaves the note scrollable at 100% but fitting at 50%.
  await page.setViewportSize({ width: 1440, height: 700 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  await page.waitForTimeout(400)

  await page.locator('[aria-label="Not metni"]').click()
  for (let index = 0; index < 20; index += 1) {
    await page.keyboard.type(`Paragraf ${index} okuma konumu denemesi.`)
    await page.keyboard.press('Enter')
  }
  await page.waitForTimeout(300)

  const scroll = page.locator('.editor__scroll')
  await scroll.evaluate((element) => {
    element.scrollTop = 300
  })
  const before = await scroll.evaluate((element) => element.scrollTop)
  await page.getByRole('button', { name: 'Uzaklaştır' }).click()
  await expect(page.locator('.editor__zoom-value')).toHaveText('90%')
  const after = await scroll.evaluate((element) => element.scrollTop)

  expect(after).toBeGreaterThan(before * 0.75)
  expect(after).toBeLessThan(before)

  const out = page.getByRole('button', { name: 'Uzaklaştır' })
  for (let step = 0; step < 4; step += 1) await out.click()
  await expect(page.locator('.editor__zoom-value')).toHaveText('50%')
  const compact = await scroll.evaluate((element) => ({
    top: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }))
  // A page that now fits the pane cannot keep a stale scroll offset.
  expect(compact.top).toBe(0)
  expect(compact.scrollHeight).toBeLessThanOrEqual(compact.clientHeight)
})

test('odak modunda da zoom denetimi erişilebilir kalır', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  await page.waitForTimeout(400)

  await page.getByRole('button', { name: 'Uzaklaştır' }).click()
  await expect(page.locator('.editor__zoom-value')).toHaveText('90%')

  await page.getByRole('button', { name: 'Odak modu' }).click()
  await expect(page.locator('.editor--zen')).toBeVisible()
  await expect(page.locator('.editor__zen-zoom')).toBeVisible()
  await expect(
    page.locator('.editor__zen-zoom .editor__zoom-value'),
  ).toHaveText('90%')

  await page
    .locator('.editor__zen-zoom')
    .getByRole('button', { name: /sıfırla/ })
    .click()
  await expect(
    page.locator('.editor__zen-zoom .editor__zoom-value'),
  ).toHaveText('100%')
  await page.getByRole('button', { name: 'Odaktan çık' }).click()
  await expect(page.locator('.editor__bar')).toBeVisible()
})

/**
 * On a wide desk the note fills its pane the way the original Mürekkep screen
 * did: the page is the pane, not a floating 920px card, and the serif title and
 * sans body still come from the stylesheet.
 */
test('1440px masaüstünde editör sayfayı tam genişlikte kullanır', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  await page.getByPlaceholder('Başlıksız not').fill('Sayfa üzerinde bir başlık')

  const sheet = await page.locator('.sheet').evaluate((el) => {
    const style = getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    return {
      width: rect.width,
      maxWidth: style.maxWidth,
      paneWidth: el.closest('.pane')?.getBoundingClientRect().width ?? 0,
    }
  })
  // No fixed reading column and no page chrome: the pane itself is the page.
  expect(sheet.maxWidth).toBe('none')
  expect(sheet.width).toBeGreaterThan(700)
  expect(sheet.width).toBeGreaterThan(sheet.paneWidth * 0.9)

  expect(
    await page
      .getByPlaceholder('Başlıksız not')
      .evaluate((el) => getComputedStyle(el).fontFamily),
  ).toContain('Lora')
  expect(
    await page
      .locator('.rich-input')
      .evaluate((el) => getComputedStyle(el).fontFamily),
  ).toContain('Inter')
  expect(
    await page
      .locator('.list-pane__head h2')
      .evaluate((heading) => heading.scrollWidth <= heading.clientWidth),
  ).toBe(true)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0)
})

/**
 * The page tint has to paint the note's page, not just the card stripe in the
 * index: the colour row lives in the format drawer's text section.
 */
test('biçim panelindeki sayfa rengi sayfanın kendisini boyar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)

  const sheet = page.locator('.sheet')
  const before = await sheet.evaluate((el) => getComputedStyle(el).backgroundColor)

  await page.getByRole('button', { name: 'Biçimlendirme araçları' }).click()
  const drawer = page.getByRole('dialog', { name: 'Biçimlendirme' })
  await expect(drawer).toBeVisible()
  await expect(
    drawer.getByRole('group', { name: 'Sayfa rengi' }),
  ).toBeVisible()
  await drawer.getByRole('button', { name: 'Sarı' }).click()
  await drawer
    .getByRole('button', { name: 'Biçimlendirme menüsünü kapat' })
    .click()

  await expect(sheet).toHaveAttribute('data-page', 'yellow')
  const after = await sheet.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(after).not.toBe(before)
  expect(after).toBe('rgb(255, 242, 189)')
})

/**
 * A phone's native picker blurs the note and the text highlight disappears
 * while it is open. The size control has to re-select the text it was aimed at
 * before it applies, otherwise choosing a number changes nothing.
 */
test('seçim kaybolsa da yazı boyutu uygulanır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  await typeBody(page, 'Boyutu değişecek metin')

  const body = page.locator('.rich-input')
  await body.click()
  await page.keyboard.press('Control+a')
  expect(await body.evaluate(() => window.getSelection()?.toString())).toContain(
    'Boyutu değişecek metin',
  )

  const size = page.locator('.note-tools__field--size select')
  await size.dispatchEvent('pointerdown')
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  await size.selectOption('24')

  // The text itself must be the sized run, not the empty marker a lost
  // selection would leave at the caret.
  const sized = body.locator('span[data-ts]', {
    hasText: 'Boyutu değişecek metin',
  })
  await expect(sized).toHaveCount(1)
  expect(
    await sized.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
  ).toBeCloseTo(24, 1)
})
