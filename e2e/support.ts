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

/** Signed-in state is visible from the rail, which exists in every layout. */
async function expectWorkspace(page: Page): Promise<void> {
  await expect(
    page.getByRole('button', { name: /Hızlı yakalama/ }).first(),
  ).toBeVisible({ timeout: 30_000 })
}

/**
 * Opens the app and drops a real Supabase session into it.
 *
 * The URL-fragment hand-off looks tempting but does not work here: the client
 * is built with `flowType: 'pkce'`, and auth-js deliberately rejects an
 * implicit `#access_token` callback in that mode (`Not a valid PKCE flow url`).
 * So the helper does what a native shell would do — it hands the tokens to
 * supabase-js through `auth.setSession()` and lets the library write its own
 * storage. Everything after that is the app's normal path.
 */
export async function signIn(
  page: Page,
  account?: TestAccount,
): Promise<TestAccount> {
  const target = account ?? (hasAccount ? primaryAccount() : MOCK_ACCOUNT)

  // Boots the app so /api/config is cached and the module is served.
  await page.goto('/')
  const session = await passwordGrant(page, target)
  lastSession = session

  const outcome = await page.evaluate(
    async ({ accessToken, refreshToken }) => {
      // Non-literal specifier: resolved by the dev server in the page, not by tsc.
      const path = '/src/client/supabase.ts'
      const module = (await import(/* @vite-ignore */ path)) as {
        getSupabase: () => Promise<{
          auth: {
            setSession: (tokens: {
              access_token: string
              refresh_token: string
            }) => Promise<{ error: { message?: string } | null }>
          }
        }>
      }
      const client = await module.getSupabase()
      const { error } = await client.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      })
      return error ? (error.message ?? 'bilinmeyen hata') : null
    },
    {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
    },
  )
  if (outcome) throw new Error(`Supabase oturumu kurulamadı: ${outcome}`)

  await expectWorkspace(page)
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
