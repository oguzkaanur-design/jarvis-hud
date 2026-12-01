import { expect, type Page } from '@playwright/test'

/**
 * The app signs in with Google, which a headless browser cannot complete: the
 * consent screen wants a real account and a second factor. The suite therefore
 * authenticates the *test user* against Supabase directly (password grant) and
 * hands the tokens to supabase-js through `auth.setSession()`, which writes the
 * session exactly the way the app's own client does. Everything after that
 * point is the real app: real session, real PostgREST calls, real RLS.
 *
 * Required environment (CI secrets or a local .env):
 *   E2E_SUPABASE_URL, E2E_SUPABASE_KEY, E2E_EMAIL, E2E_PASSWORD
 * Optional:
 *   E2E_SUPABASE_SECRET  attachment links (signed URLs) need it
 *   E2E_EMAIL_2 / E2E_PASSWORD_2  a second account for the isolation test
 */

import {
  hasAccount,
  hasSecondAccount,
  hasSecret,
  secondEmail,
  secondPassword,
  supabaseKey as publishableKey,
  supabaseUrl as projectUrl,
  testEmail,
  testPassword,
  useMock,
} from './config'

/** True when the suite talks to the local GoTrue stand-in instead of a project. */
export const usingMock = useMock
export { hasAccount, hasSecondAccount, hasSecret }

export const MISSING_ACCOUNT =
  'Supabase test hesabı tanımlı değil: E2E_SUPABASE_URL, E2E_SUPABASE_KEY, E2E_EMAIL ve E2E_PASSWORD gerekli.'

export const MISSING_SECOND_ACCOUNT =
  'İkinci test hesabı tanımlı değil: E2E_EMAIL_2 ve E2E_PASSWORD_2 gerekli.'

export type TestAccount = { email: string; password: string }

/** Accepted by e2e/mock-supabase.ts; never a real account. */
export const MOCK_ACCOUNT: TestAccount = {
  email: 'e2e@ornek.test',
  password: 'mock-password',
}

export type SupabaseSession = {
  access_token: string
  refresh_token: string
  expires_in: number
  token_type: string
}

const primaryAccount = (): TestAccount => ({
  email: testEmail,
  password: testPassword,
})

const secondAccount = (): TestAccount => ({
  email: secondEmail,
  password: secondPassword,
})

/** The tokens of the last sign-in, reused by the REST helpers below. */
let lastSession: SupabaseSession | null = null

async function passwordGrant(
  page: Page,
  account: TestAccount,
): Promise<SupabaseSession> {
  const response = await page.request.post(
    `${projectUrl}/auth/v1/token?grant_type=password`,
    {
      headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
      data: { email: account.email, password: account.password },
    },
  )
  if (!response.ok())
    throw new Error(
      `Supabase girişi başarısız (${response.status()}): ${await response.text()}\n` +
        'E2E_EMAIL/E2E_PASSWORD doğru mu, e-posta Supabase panelinde onaylı mı?',
    )
  return (await response.json()) as SupabaseSession
}

/**
 * The signed-in shell opens on the HUD; the dock's “Notlar” entry is the
 * module every editor test needs, so signing in lands on the note list.
 */
async function expectWorkspace(page: Page, notesFirst: boolean): Promise<void> {
  // The notes-only app opens straight on the list and has no dock to click.
  if (!notesFirst) {
    const dockNotes = page.getByRole('button', { name: 'Notlar' }).first()
    await expect(dockNotes).toBeVisible({ timeout: 30_000 })
    await dockNotes.click()
  }
  await expect(page.locator('.list-pane__new').first()).toBeVisible({
    timeout: 30_000,
  })
}

/**
 * Opens the app and signs in through its own e-mail/password form.
 *
 * The suite used to import `/src/client/supabase.ts` inside the page and call
 * `auth.setSession()`. That only worked while a Vite dev server served source
 * modules: the built bundle has no `/src` path, so it broke as soon as the app
 * was served the way it ships. Typing the credentials into the form is the
 * real path — the app's client and its own storage do the rest, whichever
 * server is in front of it (wrangler dev, a preview URL or the deployed site).
 */
export async function signIn(
  page: Page,
  account?: TestAccount,
  /** Entry point worth opening, e.g. `/?app=notes` for the notes-only app. */
  path = '/',
): Promise<TestAccount> {
  const target = account ?? (hasAccount ? primaryAccount() : MOCK_ACCOUNT)

  await page.goto(path)
  const form = page.locator('form.auth__form')
  await form.locator('input[type="email"]').fill(target.email)
  await form.locator('input[type="password"]').fill(target.password)
  await form.locator('button[type="submit"]').click()
  await expectWorkspace(page, path.includes('app=notes'))

  // The REST helpers below reuse the same tokens the page was given.
  lastSession = await passwordGrant(page, target)
  return target
}

/** Signs in the pre-provisioned second account (isolation test only). */
export async function signInSecondAccount(page: Page): Promise<TestAccount> {
  if (!hasSecondAccount)
    throw new Error('İkinci test hesabı tanımlı değil (E2E_EMAIL_2).')
  return signIn(page, secondAccount())
}

export async function signOut(page: Page): Promise<void> {
  lastSession = null
  await page.locator('.rail__signout').first().click()
  await expect(
    page.getByRole('button', { name: /Google ile devam et/ }),
  ).toBeVisible()
}

/** Creates a blank note and leaves the editor open. */
export async function newNote(page: Page): Promise<void> {
  await page.locator('.list-pane__new').first().click()
  await page.getByRole('menuitem', { name: /^Boş not/ }).click()
  await expect(page.locator('[aria-label="Not metni"]')).toBeVisible()
}

export const noteBody = (page: Page) => page.locator('[aria-label="Not metni"]')

export async function typeBody(page: Page, text: string): Promise<void> {
  await noteBody(page).click()
  await page.keyboard.type(text)
}

/** Waits for the autosave line that appears once the note reached the server. */
export async function expectSaved(page: Page): Promise<void> {
  await expect(page.locator('.editor__foot')).toContainText('Otomatik kaydedildi')
}

/**
 * The block library used to be read from the Worker. It lives in Postgres now,
 * so the test asks PostgREST with the session token — the same rows, the same
 * row level security the browser goes through.
 */
export async function fetchBlocks(
  page: Page,
): Promise<{ text: string; name: string }[]> {
  const session = lastSession ?? (await passwordGrant(page, primaryAccount()))
  lastSession = session
  const response = await page.request.get(
    `${projectUrl}/rest/v1/blocks?select=text,name&deleted=eq.false`,
    {
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${session.access_token}`,
      },
    },
  )
  if (!response.ok())
    throw new Error(`Bloklar okunamadı (${response.status()}): ${await response.text()}`)
  return (await response.json()) as { text: string; name: string }[]
}

/** A 1×1 transparent PNG, small enough to upload in every run. */
export const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
