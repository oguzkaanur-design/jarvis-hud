import { expect, test } from '@playwright/test'

/**
 * The landing screen carries the two phone apps. The notes APK is served by
 * this site (`/Murekkep-<sürüm>.apk`, published from build artifacts) and the
 * shopping app links to its newest GitHub release. No account is needed: this
 * is the screen a fresh phone sees first.
 */
test('giriş ekranı iki uygulamanın indirme bağlantısını gösterir', async ({
  page,
}) => {
  await page.goto('/')

  const install = page.locator('.install').first()
  await expect(install).toBeVisible()
  await expect(
    install.getByRole('link', { name: /Mürekkep/ }),
  ).toHaveAttribute('href', /^\/Murekkep-\d+\.\d+\.\d+\.apk$/)
  await expect(install.getByRole('link', { name: /Korb/ })).toHaveAttribute(
    'href',
    /releases\/(download|latest)\/.+\.apk$/,
  )
})
