/**
 * One place decides whether the suite talks to a real Supabase project or to
 * the local GoTrue stand-in.
 *
 * A real run needs all four: project URL, publishable key, and a confirmed test
 * account. The project values may come from the E2E_* names or from the plain
 * SUPABASE_* secrets the Worker already uses, so only the account has to be
 * added for a real run. Without the account the suite stays on the mock and the
 * hand-off test runs on every machine.
 */

const pick = (...names: string[]): string => {
  for (const name of names) {
    const value = (process.env[name] ?? '').trim()
    if (value) return value
  }
  return ''
}

const projectUrl = pick('E2E_SUPABASE_URL', 'SUPABASE_URL').replace(/\/+$/, '')
const publishableKey = pick(
  'E2E_SUPABASE_KEY',
  'SUPABASE_PUBLISHABLE_KEY',
)
const secretKey = pick('E2E_SUPABASE_SECRET', 'SUPABASE_SECRET_KEY')

export const testEmail = pick('E2E_EMAIL')
export const testPassword = process.env.E2E_PASSWORD ?? ''
export const secondEmail = pick('E2E_EMAIL_2')
export const secondPassword = process.env.E2E_PASSWORD_2 ?? ''

/** A real project is used only when the whole set is present. */
export const hasAccount = Boolean(
  projectUrl && publishableKey && testEmail && testPassword,
)

export const hasSecondAccount = Boolean(hasAccount && secondEmail && secondPassword)

/** No account: the suite falls back to the local stand-in. */
export const useMock = !hasAccount

export const mockUrl = 'http://127.0.0.1:54321'
export const mockKey = 'mock-publishable-key'

export const supabaseUrl = useMock ? mockUrl : projectUrl
export const supabaseKey = useMock ? mockKey : publishableKey
export const supabaseSecret = useMock ? '' : secretKey

/** Attachment links need the server-only key; without it that test is skipped. */
export const hasSecret = Boolean(supabaseSecret)
