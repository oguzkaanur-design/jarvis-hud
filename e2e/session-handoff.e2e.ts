import { expect, test } from '@playwright/test'
import { usingMock, signIn } from './support'

/**
 * Proves the piece the other tests rely on: the password grant produces tokens,
 * supabase-js accepts them through `setSession` and persists them under its own
 * storage key, and a reload keeps the account signed in. Runs against the local
 * GoTrue stand-in, so it needs no secrets.
 */
test.skip(
  !usingMock,
  'Gerçek proje tanımlıyken bu kontrol taklit sunucuya değil projeye gider.',
)

test('a Supabase session signed in by the helper survives a reload', async ({
  page,
}) => {
  const account = await signIn(page)

  // The workspace only renders once useSession adopted the account.
  await expect(
    page.getByRole('button', { name: /Hızlı yakalama/ }).first(),
  ).toBeVisible()

  // supabase-js wrote the session into its own storage slot.
  const keys = await page.evaluate(() => Object.keys(window.localStorage))
  const stored = keys.filter(
    (key) => key.startsWith('sb-') && key.endsWith('-auth-token'),
  )
  expect(stored.length).toBeGreaterThan(0)
  expect(account.email).toContain('@')

  // A reload restores the account from storage, not from the URL.
  await page.reload()
  await expect(
    page.getByRole('button', { name: /Hızlı yakalama/ }).first(),
  ).toBeVisible()
})
