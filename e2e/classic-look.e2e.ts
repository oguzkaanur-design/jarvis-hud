import { expect, test, type Page } from '@playwright/test'
import { hasAccount, newNote, signIn, typeBody, usingMock } from './support'

/**
 * Klasik görünümün 1.x ölçülerini kilitler.
 *
 * Not defteri kabuğu iki görünümde de `app--classic` sınıfını taşıdığı için
 * `notes-2.1.css` her zaman yükleniyor: 2.1 kuralları Klasik'e de sızmaya çok
 * müsait. Klasik bloğu yalnızca 2.1'in farklı verdiği özellikleri geri alıyor,
 * geri kalan her şey taban `style.css`'ten (2.0) geliyor. Bu test o dengeyi
 * sabitler: bir CSS budaması ya da yeni bir 2.1 kuralı başlığı, kâğıdı, kartı,
 * rayı, defter başlığını veya gövde ritmini sessizce değiştirirse burada
 * kırılır.
 *
 * Sayılar `style.css`'teki 1.x değerleridir: başlık clamp(26px, 3vw, 36px),
 * kâğıt 18px clamp(20px, 3.4vw, 48px) 72px, kart 126px / 13px köşe / 1px kenar,
 * ray 40px "Yeni not" + 32px komut düğmeleri, defter başlığı 10px büyük harf,
 * gövde ritmi 1.35 / 0.42em.
 */

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

type Snapshot = {
  look: string | null
  editorialStyle: boolean
  rhythm: { line: string; para: string }
  width: number
  title: { font: string; family: string; weight: string; padding: string }
  sheet: { padTop: string; padLeft: string; padBottom: string; border: string; radius: string }
  card: { minHeight: string; padding: string; radius: string; border: string }
  cardTitle: { font: string }
  rail: {
    newNote: number
    newNoteIcon: number
    quick: number
    quickIcon: number
    vault: number
    brand: string
  }
  group: { font: string; style: string; family: string; display: string; before: string }
  stripText: string | null
  index: string | null
}

async function openLook(page: Page, label: 'Klasik' | 'Editoryal (2.0)') {
  await page.getByRole('button', { name: 'Ayarlar', exact: true }).first().click()
  await page.getByRole('button', { name: label, exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.modal')).toHaveCount(0)
}

const measure = (page: Page) =>
  page.evaluate((): Snapshot => {
    const style = (sel: string) => {
      const el = document.querySelector(sel)
      return el ? getComputedStyle(el) : null
    }
    const rect = (sel: string) => {
      const el = document.querySelector(sel)
      if (!el) return 0
      return Math.round(el.getBoundingClientRect().height)
    }
    const width = (sel: string) => {
      const el = document.querySelector(sel)
      if (!el) return 0
      return Math.round(el.getBoundingClientRect().width)
    }
    const root = getComputedStyle(document.documentElement)
    const title = style('.title-input')
    const sheet = style('.sheet')
    const card = style('.note-card')
    const cardTitle = style('.note-card__title')
    const group = style('.note-group__title')
    const groupEl = document.querySelector('.note-group__title')
    const stripText = document.querySelector('.editor__strip .editor__action-text')
    const index = document.querySelector('.note-card__index')
    return {
      look: document.documentElement.dataset.look ?? null,
      editorialStyle: Boolean(document.getElementById('murekkep-editorial-styles')),
      rhythm: {
        line: root.getPropertyValue('--note-line').trim(),
        para: root.getPropertyValue('--note-para').trim(),
      },
      width: window.innerWidth,
      title: {
        font: title?.fontSize ?? '',
        family: title?.fontFamily.split(',')[0].replace(/["']/g, '') ?? '',
        weight: title?.fontWeight ?? '',
        padding: title?.padding ?? '',
      },
      sheet: {
        padTop: sheet?.paddingTop ?? '',
        padLeft: sheet?.paddingLeft ?? '',
        padBottom: sheet?.paddingBottom ?? '',
        border: sheet?.borderTopWidth ?? '',
        radius: sheet?.borderTopLeftRadius ?? '',
      },
      card: {
        minHeight: card?.minHeight ?? '',
        padding: card?.padding ?? '',
        radius: card?.borderTopLeftRadius ?? '',
        border: card?.borderTopWidth ?? '',
      },
      cardTitle: { font: cardTitle?.fontSize ?? '' },
      rail: {
        newNote: rect('.new-note'),
        newNoteIcon: width('.new-note svg'),
        quick: rect('.rail__quick .quick-capture'),
        quickIcon: width('.rail__quick .quick-capture svg'),
        vault: rect('.quick-capture--vault'),
        brand: (document.querySelector('.rail__brand small')?.textContent ?? '').trim(),
      },
      group: {
        font: group?.fontSize ?? '',
        style: group?.fontStyle ?? '',
        family: group?.fontFamily.split(',')[0].replace(/["']/g, '') ?? '',
        display: group?.display ?? '',
        before: groupEl ? getComputedStyle(groupEl, '::before').content : '',
      },
      stripText: stripText ? getComputedStyle(stripText).display : null,
      index: index ? getComputedStyle(index).display : null,
    }
  })

test.skip(!hasAccount && !usingMock, 'Supabase test hesabı tanımlı değil.')

test('klasik görünüm 1.x ölçülerini korur', async ({ page }) => {
  await signIn(page, undefined, '/?app=notes')
  await newNote(page)
  await typeBody(page, 'Klasik ölçü kilidi')
  // Defter başlığı ("BUGÜN") ve kart listesi ancak not varken görünür.
  await expect(page.locator('.note-group__title').first()).toBeVisible()

  await openLook(page, 'Klasik')
  await expect(page.locator('html')).toHaveAttribute('data-look', 'klasik')

  const classic = await measure(page)
  const vw = classic.width

  // Editoryal katman Klasik'te hiç yüklenmez.
  expect(classic.editorialStyle).toBe(false)

  // Gövde ritmi: 2.1'in 1.55 / 0.55em'i değil, 2.0'ın 1.35 / 0.42em'i.
  expect(classic.rhythm).toEqual({ line: '1.35', para: '.42em' })

  // Not başlığı: clamp(26px, 3vw, 36px) Lora 600.
  expect(parseFloat(classic.title.font)).toBeCloseTo(
    clamp(0.03 * vw, 26, 36),
    1,
  )
  expect(classic.title.family).toBe('Lora')
  expect(classic.title.weight).toBe('600')
  expect(classic.title.padding).toBe('6px 0px 2px')

  // Kâğıt: 18px clamp(20px, 3.4vw, 48px) 72px, çerçevesiz.
  expect(classic.sheet.padTop).toBe('18px')
  expect(parseFloat(classic.sheet.padLeft)).toBeCloseTo(
    clamp(0.034 * vw, 20, 48),
    1,
  )
  expect(classic.sheet.padBottom).toBe('72px')
  expect(classic.sheet.border).toBe('0px')
  expect(classic.sheet.radius).toBe('0px')

  // Kart: 126px, 11/11/9/14px, 13px köşe, 1px kenar.
  expect(classic.card).toEqual({
    minHeight: '126px',
    padding: '11px 11px 9px 14px',
    radius: '13px',
    border: '1px',
  })
  expect(classic.cardTitle.font).toBe('12.5px')

  // Ray: 40px "Yeni not" (17px ikon), 32px komut düğmeleri (16px ikon),
  // 32px kilitli notlar ve 1.x marka satırı.
  expect(classic.rail.newNote).toBe(40)
  expect(classic.rail.newNoteIcon).toBe(17)
  expect(classic.rail.quick).toBe(32)
  expect(classic.rail.quickIcon).toBe(16)
  expect(classic.rail.vault).toBe(32)
  expect(classic.rail.brand).toBe('Her cihazda aynı defter')

  // Defter başlığı: 10px Inter, normal, çizgisiz.
  expect(classic.group).toEqual({
    font: '10px',
    style: 'normal',
    family: 'Inter',
    display: 'block',
    before: 'none',
  })

  // 2.1'in metinsiz şeridi ve kart numara oluğu Klasik'te kapalı.
  expect(classic.stripText).toBe('block')
  expect(classic.index).toBe('none')

  // Editoryal'e dönünce aynı ölçüler 2.1'e döner: katman geri gelir, başlık
  // büyür, defter başlığı serif italik olur.
  await openLook(page, 'Editoryal (2.0)')
  await expect(page.locator('html')).toHaveAttribute('data-look', 'editoryal')

  const editorial = await measure(page)
  expect(editorial.editorialStyle).toBe(true)
  expect(parseFloat(editorial.title.font)).toBeGreaterThan(
    parseFloat(classic.title.font),
  )
  expect(editorial.group.style).toBe('italic')
  expect(editorial.index).not.toBe('none')
  expect(editorial.rail.brand).toBe('Editoryal defter')
})
